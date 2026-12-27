import { Injectable } from "@nestjs/common";
import { z } from "zod";
import { ApiError, errorBody } from "../common/api-error";
import { withRetry } from "../common/db";
import { getConfig } from "../config";
import { PrismaService } from "../infra/prisma.service";
import { AuthUser } from "../auth/auth.types";
import { OrdersService } from "../orders/orders.service";
import { signWebhook, verifyWebhookSignature } from "./signature";

const webhookSchema = z.object({
  id: z.string().min(1).max(200),
  type: z.string().min(1).max(80),
  data: z.object({
    order_id: z.string().uuid(),
    amount: z.number().int().nonnegative(),
  }),
});

const messages: Record<string, string> = {
  NOT_FOUND: "Order not found.",
  AMOUNT_MISMATCH: "The payment amount does not match the order total.",
  VALIDATION_ERROR: "Unsupported payment event type.",
};

@Injectable()
export class PaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly orders: OrdersService,
  ) {}

  async handle(rawBody: Buffer, signature: string | undefined) {
    const cfg = getConfig();
    verifyWebhookSignature(rawBody, signature, cfg.PAYMENT_WEBHOOK_SECRET, cfg.PAYMENT_WEBHOOK_TOLERANCE_SECONDS);
    let json: unknown;
    try {
      json = JSON.parse(rawBody.toString("utf8"));
    } catch {
      throw new ApiError(400, "VALIDATION_ERROR", "Payment webhook body must be JSON.");
    }
    const parsed = webhookSchema.safeParse(json);
    if (!parsed.success) throw new ApiError(400, "VALIDATION_ERROR", "Payment webhook payload is invalid.");
    return this.apply(parsed.data);
  }

  async mockComplete(user: AuthUser, orderId: string) {
    if (!getConfig().mockPayments) throw new ApiError(404, "NOT_FOUND", "Mock payments are disabled.");
    const order = await this.orders.get(orderId, user);
    if (user.role !== "CUSTOMER" || order.customer_id !== user.entity_id) {
      throw new ApiError(403, "FORBIDDEN", "Only the customer can complete a mock payment for this order.");
    }
    const payload = {
      id: `mock_${orderId}_${Date.now()}`,
      type: "payment.succeeded",
      data: { order_id: orderId, amount: order.total },
    };
    const raw = Buffer.from(JSON.stringify(payload));
    const signed = signWebhook(raw.toString("utf8"), getConfig().PAYMENT_WEBHOOK_SECRET);
    return this.handle(raw, signed.header);
  }

  private async apply(event: z.infer<typeof webhookSchema>) {
    const result = await withRetry(() =>
      this.prisma.$transaction(async (tx) => {
        const inserted = await tx.$queryRaw<{ id: string }[]>`
          INSERT INTO payment_webhook_events (id, type, order_id, amount, status, error_code, response_status, created_at)
          VALUES (
            ${event.id},
            ${event.type},
            ${event.data.order_id},
            ${event.data.amount},
            'PROCESSED'::"WebhookStatus",
            NULL,
            200,
            NOW()
          )
          ON CONFLICT (id) DO NOTHING
          RETURNING id
        `;
        if (!inserted.length) {
          const existing = await tx.paymentWebhookEvent.findUnique({ where: { id: event.id } });
          if (!existing) return { http: 200, body: { received: true, duplicate: true } };
          if(existing.type!==event.type||existing.orderId!==event.data.order_id||existing.amount!==event.data.amount)throw new ApiError(409,"EVENT_CONFLICT","Event ID already used.");
          if (existing.errorCode) {
            return {
              http: existing.responseStatus,
              body: errorBody(existing.errorCode, messages[existing.errorCode] ?? "Payment event was rejected."),
            };
          }
          return { http: 200, body: { received: true, duplicate: true } };
        }

        if (event.type !== "payment.succeeded" && event.type !== "payment.failed") {
          await this.reject(tx, event.id, "VALIDATION_ERROR", 400);
          return { http: 400, body: errorBody("VALIDATION_ERROR", messages.VALIDATION_ERROR) };
        }

        await tx.$queryRaw`SELECT id FROM orders WHERE id = ${event.data.order_id}::uuid FOR UPDATE`;
        const order = await tx.order.findUnique({ where: { id: event.data.order_id } });
        if (!order) {
          await this.reject(tx, event.id, "NOT_FOUND", 404);
          return { http: 404, body: errorBody("NOT_FOUND", messages.NOT_FOUND) };
        }
        if (order.total !== event.data.amount) {
          await this.reject(tx, event.id, "AMOUNT_MISMATCH", 400);
          return { http: 400, body: errorBody("AMOUNT_MISMATCH", messages.AMOUNT_MISMATCH) };
        }

        if (event.type === "payment.succeeded") {
          if (order.paymentStatus !== "SUCCEEDED") {
            await tx.order.update({ where: { id: order.id }, data: { paymentStatus: "SUCCEEDED" } });
            await tx.payment.update({
              where: { orderId: order.id },
              data: { status: "SUCCEEDED", amount: event.data.amount, paidAt: new Date() },
            });
          }
          return { http: 200, body: { received: true } };
        }

        if (order.paymentStatus !== "SUCCEEDED") {
          await tx.order.update({ where: { id: order.id }, data: { paymentStatus: "FAILED" } });
          await tx.payment.update({ where: { orderId: order.id }, data: { status: "FAILED" } });
        }
        return { http: 200, body: { received: true } };
      }),
    );
    return result;
  }

  private async reject(
    tx: import("@prisma/client").Prisma.TransactionClient,
    id: string,
    errorCode: string,
    responseStatus: number,
  ) {
    await tx.paymentWebhookEvent.update({
      where: { id },
      data: { status: "REJECTED", errorCode, responseStatus },
    });
  }
}
