import { ApiBearerAuth } from '@nestjs/swagger';
import { Body, Controller, Get, Query, Param, Post, Req } from "@nestjs/common";
import { TrackingService } from "../tracking/tracking.service";
import { Roles } from "../auth/auth.guard";
import { z } from "zod";
import { ZodPipe } from "../common/zod.pipe";
import { AuthUser } from "../auth/auth.types";
import { RedisService } from "../infra/redis.service";
import { PrismaService } from "../infra/prisma.service";
import { ApiError } from "../common/api-error";

const locationSchema = z.object({
  lat: z.number().gte(-85.05112878).lte(85.05112878),
  lng: z.number().gte(-180).lte(180),
});
@ApiBearerAuth()
@Controller("riders")
export class RidersController {
  constructor(
    private readonly tracking: TrackingService,
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}
  @Roles("ADMIN")
  @Get()
  async fleet() {
    const riders = await this.prisma.rider.findMany({
      select: {
        id: true,
        capacity: true,
        activeCount: true,
        lastSeenAt: true,
        lat: true,
        lng: true,
        status: true,
      },
    });
    if (!riders.length) return [];
    const ids = riders.map((r) => r.id);
    const [seen, positions] = await Promise.all([
      this.redis.client.mget(
        ...ids.map((id) => this.redis.key("presence:rider:" + id)),
      ),
      this.redis.client.geopos(this.redis.key("geo:riders"), ...ids),
    ]);
    return riders.map((r, i) => ({
      ...r,
      online: !!seen[i],
      lat: positions[i] ? Number(positions[i]![1]) : r.lat,
      lng: positions[i] ? Number(positions[i]![0]) : r.lng,
    }));
  }

  @Post(":id/offline")
  async offline(@Param("id") id: string, @Req() req: { user: AuthUser }) {
    if (req.user.role !== "RIDER" || req.user.entity_id !== id)
      throw new ApiError(403, "FORBIDDEN", "Wrong rider");
    await this.prisma.rider.update({
      where: { id },
      data: { status: "OFFLINE" },
    });
    await this.redis.client
      .multi()
      .del(
        this.redis.key("presence:rider:" + id),
        this.redis.key("sample:" + id),
      )
      .zrem(this.redis.key("geo:riders"), id)
      .zrem(this.redis.key("seen"), id)
      .exec();
    return { online: false };
  }

  @Post(":id/location")
  async location(
    @Param("id") id: string,
    @Req() req: { user: AuthUser },
    @Body(new ZodPipe(locationSchema)) body: z.infer<typeof locationSchema>,
  ) {
    if (req.user.role !== "RIDER" || req.user.entity_id !== id)
      throw new ApiError(
        403,
        "FORBIDDEN",
        "Only the rider can update their location.",
      );
    if (await this.redis.ping(id, body.lat, body.lng))
      await this.prisma.rider.update({
        where: { id },
        data: {
          lat: body.lat,
          lng: body.lng,
          lastSeenAt: new Date(),
          status: "ONLINE",
        },
      });
    const key = this.redis.key("rider:orders:" + id);
    const cached = await this.redis.client.get(key);
    const active: string[] = cached
      ? JSON.parse(cached)
      : (
          await this.prisma.assignment.findMany({
            where: { riderId: id, releasedAt: null },
            select: { orderId: true },
          })
        ).map((a) => a.orderId);
    if (!cached)
      await this.redis.client.set(key, JSON.stringify(active), "EX", 5);
    for (const orderId of active)
      await this.tracking.publish(orderId, {
        type: "location",
        rider: { ...body, online: true },
        eta: await this.tracking.estimateForOrder(orderId, body),
      });
    return {
      rider_id: id,
      lat: body.lat,
      lng: body.lng,
      recorded_at: new Date().toISOString(),
    };
  }
  @Get(":id/offers")
  offers(
    @Query("details") details: string,
    @Param("id") id: string,
    @Req() req: { user: AuthUser },
  ) {
    if (req.user.role !== "RIDER" || req.user.entity_id !== id)
      throw new ApiError(
        403,
        "FORBIDDEN",
        "Only the rider can view their offers.",
      );
    return this.prisma.dispatchOffer
      .findMany({
        where: {
          riderId: id,
          status: "PENDING",
          expiresAt: { gt: new Date() },
        },
        select: { id: true, orderId: true, expiresAt: true },
      })
      .then((offers) => ({
        offers: offers.map((o) => ({
          offer_id: o.id,
          order_id: o.orderId,
          ...(details === "1" ? { expires_at: o.expiresAt } : {}),
        })),
      }));
  }
  @Post(":id/offers/:offerId/accept")
  async accept(
    @Param("id") id: string,
    @Param("offerId") offerId: string,
    @Req() req: { user: AuthUser },
  ) {
    if (req.user.role !== "RIDER" || req.user.entity_id !== id)
      throw new ApiError(
        403,
        "FORBIDDEN",
        "Only the rider can accept this offer.",
      );
    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM orders WHERE id = (SELECT order_id FROM dispatch_offers WHERE id = ${offerId}::uuid) FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM riders WHERE id=${id}::uuid AND active_count BETWEEN 1 AND capacity FOR UPDATE`;
      const actionable = await tx.$queryRaw<
        { id: string }[]
      >`SELECT id FROM dispatch_offers WHERE id=${offerId}::uuid AND expires_at>clock_timestamp() FOR UPDATE`;
      const offer = await tx.dispatchOffer.findUnique({
        where: { id: offerId },
      });
      if (
        !offer ||
        offer.riderId !== id ||
        offer.status !== "PENDING" ||
        !actionable.length
      )
        throw new ApiError(
          409,
          "OFFER_EXPIRED",
          "This offer is no longer actionable.",
        );
      const order = await tx.order.findUnique({ where: { id: offer.orderId } });
      if (!order || order.status !== "READY" || order.riderId)
        throw new ApiError(
          409,
          "ORDER_UNAVAILABLE",
          "This order is no longer available.",
        );
      const changed =
        await tx.$executeRaw`UPDATE dispatch_offers SET status='ACCEPTED',resolved_at=clock_timestamp() WHERE id=${offerId}::uuid AND status='PENDING' AND expires_at>clock_timestamp() AND EXISTS(SELECT 1 FROM riders WHERE id=${id}::uuid AND active_count BETWEEN 1 AND capacity)`;
      if (!changed)
        throw new ApiError(
          409,
          "OFFER_EXPIRED",
          "Offer expired or reservation lost.",
        );
      await tx.order.update({ where: { id: order.id }, data: { riderId: id } });
      await tx.assignment.create({
        data: { orderId: order.id, riderId: id, offerId },
      });

      return { accepted: true, order_id: order.id, offer_id: offerId };
    });
    await this.redis.client.del(
      this.redis.key("rider:orders:" + id),
      this.redis.key("order:ends:" + result.order_id),
    );
    await this.tracking.publish(result.order_id, {
      type: "assignment",
      rider_id: id,
    });
    return result;
  }
}
