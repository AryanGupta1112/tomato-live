import { createHash } from "crypto";
import { Injectable } from "@nestjs/common";
import { OrderStatus, Prisma, UserRole } from "@prisma/client";
import { z } from "zod";
import { ApiError } from "../common/api-error";
import { withRetry } from "../common/db";
import { orderInclude, presentOrder } from "../common/order-presenter";
import { PrismaService } from "../infra/prisma.service";
import { RedisService } from "../infra/redis.service";
import { AuthUser, canTransition } from "../auth/auth.types";
import { expirePendingOffers, releaseAssignment } from "./capacity";

export const createOrderSchema = z.object({
  restaurant_id: z.string().uuid(),
  items: z
    .array(
      z.object({
        menu_item_id: z.string().uuid(),
        quantity: z.number().int().positive().max(20),
      }),
    )
    .min(1)
    .max(30),
  delivery_address: z.string().min(3).max(300),
  delivery_lat: z.number().gte(-90).lte(90),
  delivery_lng: z.number().gte(-180).lte(180),
});

export const statusSchema = z.object({
  status: z.enum(["ACCEPTED", "READY", "PICKED_UP", "DELIVERED", "CANCELLED"]),
  reason: z.string().max(300).optional(),
});

const timestampField: Partial<Record<OrderStatus, string>> = {
  ACCEPTED: "acceptedAt",
  READY: "readyAt",
  PICKED_UP: "pickedUpAt",
  DELIVERED: "deliveredAt",
  CANCELLED: "cancelledAt",
};

@Injectable()
export class OrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  async create(user: AuthUser, body: z.infer<typeof createOrderSchema>, rawBody: Buffer, idempotencyKey?: string) {
    if (user.role !== UserRole.CUSTOMER) {
      throw new ApiError(403, "FORBIDDEN", "Only customers can place orders.");
    }
    const result = await withRetry(() =>
      this.prisma.$transaction(async (tx) => {
        const hash = createHash("sha256").update(JSON.stringify(body)).digest("hex");
        let idempotencyId: string | null = null;
        if (idempotencyKey) {
          const inserted = await tx.$queryRaw<{ id: string }[]>`
            INSERT INTO idempotency_records (id, customer_id, key, request_hash, status, created_at)
            VALUES (
              gen_random_uuid(),
              ${user.entity_id}::uuid,
              ${idempotencyKey},
              ${hash},
              'IN_PROGRESS'::"IdempotencyStatus",
              NOW()
            )
            ON CONFLICT (customer_id, key) DO NOTHING
            RETURNING id
          `;
          if (!inserted.length) {
            const existing = await tx.idempotencyRecord.findUnique({
              where: { customerId_key: { customerId: user.entity_id, key: idempotencyKey } },
            });
            if (!existing || !existing.orderId) {
              throw new ApiError(409, "IDEMPOTENCY_IN_PROGRESS", "A request with this idempotency key is still in progress.");
            }
            if (existing.requestHash !== hash) {
              throw new ApiError(409, "IDEMPOTENCY_CONFLICT", "This idempotency key was already used with a different payload.");
            }
            const prior = await tx.order.findUniqueOrThrow({ where: { id: existing.orderId }, include: orderInclude });
            return { order: prior, replayed: true };
          }
          idempotencyId = inserted[0].id;
        }

        const restaurant = await tx.restaurant.findUnique({ where: { id: body.restaurant_id } });
        if (!restaurant) throw new ApiError(404, "NOT_FOUND", "Restaurant not found.");
        const quantities = new Map<string, number>();
        for (const item of body.items) {
          quantities.set(item.menu_item_id, (quantities.get(item.menu_item_id) ?? 0) + item.quantity);
        }
        const menu = await tx.menuItem.findMany({
          where: { id: { in: [...quantities.keys()] }, restaurantId: restaurant.id, available: true },
        });
        if (menu.length !== quantities.size) {
          throw new ApiError(400, "VALIDATION_ERROR", "One or more menu items are unavailable at this restaurant.");
        }
        const lines = menu.map((item) => ({
          menuItemId: item.id,
          name: item.name,
          quantity: quantities.get(item.id) ?? 1,
          unitPrice: item.price,
        }));
        const total = lines.reduce((sum, line) => sum + line.unitPrice * line.quantity, 0);
        const order = await tx.order.create({
          data: {
            customerId: user.entity_id,
            restaurantId: restaurant.id,
            status: "PLACED",
            paymentStatus: "PENDING",
            total,
            currency: "INR",
            deliveryAddress: body.delivery_address,
            deliveryLat: body.delivery_lat,
            deliveryLng: body.delivery_lng,
            items: { create: lines },
            payment: { create: { amount: total, status: "PENDING" } },
            history: {
              create: {
                fromStatus: null,
                toStatus: "PLACED",
                actorId: user.entity_id,
                actorRole: user.role,
              },
            },
          },
          include: orderInclude,
        });
        if (idempotencyId) {
          await tx.idempotencyRecord.update({
            where: { id: idempotencyId },
            data: { orderId: order.id, status: "COMPLETE" },
          });
        }
        return { order, replayed: false };
      }),
    );
    return presentOrder(result.order);
  }

  async get(orderId: string, user: AuthUser) {
    const order = await this.prisma.order.findUnique({ where: { id: orderId }, include: orderInclude });
    if (!order) throw new ApiError(404, "NOT_FOUND", "Order not found.");
    await this.assertCanView(order, user);
    return presentOrder(order);
  }

  async listFor(user: AuthUser) {
    const where =
      user.role === "ADMIN"
        ? {}
        : user.role === "CUSTOMER"
          ? { customerId: user.entity_id }
          : user.role === "RESTAURANT"
            ? { restaurantId: user.entity_id }
            : user.role === "RIDER"
              ? { riderId: user.entity_id }
              : { id: "00000000-0000-0000-0000-000000000000" };
    const orders = await this.prisma.order.findMany({
      where,
      include: orderInclude,
      orderBy: { placedAt: "desc" },
      take: 100,
    });
    return { orders: orders.map((order) => presentOrder(order)) };
  }

  async transition(orderId: string, to: OrderStatus, user: AuthUser, reason?: string) {
    const published = await withRetry(() =>
      this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM orders WHERE id = ${orderId}::uuid FOR UPDATE`;
        const order = await tx.order.findUnique({ where: { id: orderId }, include: orderInclude });
        if (!order) throw new ApiError(404, "NOT_FOUND", "Order not found.");
        this.assertTransitionActor(order, to, user);
        if (order.status === "DELIVERED" || order.status === "CANCELLED") {
          throw new ApiError(409, "ORDER_TERMINAL", "Terminal orders cannot be modified.");
        }
        if (!canTransition(order.status, to)) {
          throw new ApiError(409, "INVALID_STATE_TRANSITION", "The requested order transition is not allowed.");
        }
        if (to === "ACCEPTED" && order.paymentStatus !== "SUCCEEDED") {
          throw new ApiError(409, "PAYMENT_REQUIRED", "The restaurant can accept an order only after payment succeeds.");
        }
        if ((to === "PICKED_UP" || to === "DELIVERED") && order.riderId !== user.entity_id) {
          throw new ApiError(403, "FORBIDDEN", "Only the assigned rider can update this delivery.");
        }
        if (to === "PICKED_UP" && !order.riderId) {
          throw new ApiError(409, "INVALID_STATE_TRANSITION", "A rider must accept the order before pickup.");
        }

        const data: Prisma.OrderUpdateInput = { status: to };
        const field = timestampField[to];
        if (field) (data as Record<string, Date>)[field] = new Date();
        if (to === "CANCELLED") data.cancelReason = reason ?? null;

        const updated = await tx.order.update({
          where: { id: order.id },
          data,
          include: orderInclude,
        });
        await tx.orderStatusHistory.create({
          data: {
            orderId: order.id,
            fromStatus: order.status,
            toStatus: to,
            actorId: user.entity_id,
            actorRole: user.role,
            reason: reason ?? null,
          },
        });
        await tx.deliveryEvent.create({
          data: { orderId: order.id, type: "status", payload: { from: order.status, to, reason: reason ?? null } },
        });

        const releasedRiders: string[] = [];
        if (to === "READY") {
          await tx.outboxEvent.create({
            data: { type: "dispatch.requested", payload: { orderId: order.id } },
          });
        }
        if (to === "CANCELLED") {
          releasedRiders.push(...(await expirePendingOffers(tx, order.id)));
          const assigned = await releaseAssignment(tx, order.id);
          if (assigned) releasedRiders.push(assigned);
        }
        if (to === "DELIVERED") {
          const assigned = await releaseAssignment(tx, order.id);
          if (assigned) releasedRiders.push(assigned);
        }
        return { order: await tx.order.findUniqueOrThrow({where:{id:updated.id},include:orderInclude}), releasedRiders };
      }),
    );

    await this.redis.client.del(this.redis.key(`order:ends:${orderId}`));
    for (const riderId of published.releasedRiders) {
      await this.redis.client.del(this.redis.key(`rider:orders:${riderId}`));
    }
    return presentOrder(published.order);
  }

  private assertTransitionActor(
    order: { customerId: string; restaurantId: string; riderId: string | null; status: OrderStatus },
    to: OrderStatus,
    user: AuthUser,
  ) {
    if (to === "ACCEPTED" || to === "READY") {
      if (user.role !== UserRole.RESTAURANT || user.entity_id !== order.restaurantId) {
        throw new ApiError(403, "FORBIDDEN", "Only the restaurant can accept or mark this order ready.");
      }
    }
    if (to === "PICKED_UP" || to === "DELIVERED") {
      if (user.role !== UserRole.RIDER) {
        throw new ApiError(403, "FORBIDDEN", "Only the assigned rider can pick up or deliver this order.");
      }
    }
    if (to === "CANCELLED") {
      const open = order.status === "PLACED" || order.status === "ACCEPTED" || order.status === "READY";
      const customerOk = user.role === UserRole.CUSTOMER && user.entity_id === order.customerId && open;
      const restaurantOk = user.role === UserRole.RESTAURANT && user.entity_id === order.restaurantId && open;
      const adminOk = user.role === UserRole.ADMIN && order.status !== "DELIVERED" && order.status !== "CANCELLED";
      if (!customerOk && !restaurantOk && !adminOk) {
        throw new ApiError(403, "FORBIDDEN", "You cannot cancel this order.");
      }
    }
  }

  private async assertCanView(
    order: { id: string; customerId: string; restaurantId: string; riderId: string | null },
    user: AuthUser,
  ) {
    if (user.role === UserRole.ADMIN) return;
    if (user.role === UserRole.CUSTOMER && user.entity_id === order.customerId) return;
    if (user.role === UserRole.RESTAURANT && user.entity_id === order.restaurantId) return;
    if (user.role === UserRole.RIDER && user.entity_id === order.riderId) return;
    throw new ApiError(403, "FORBIDDEN", "You cannot access this order.");
  }
}
