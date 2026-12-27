import {ApiBearerAuth} from "@nestjs/swagger";
import { Body, Controller, Get, Post, Req } from "@nestjs/common";
import { z } from "zod";
import { Roles } from "../auth/auth.guard";
import { AuthUser } from "../auth/auth.types";
import { TrackingService } from "../tracking/tracking.service";
import { OrdersService } from "../orders/orders.service";
import { PrismaService } from "../infra/prisma.service";
import { getConfig } from "../config";
import { ApiError } from "../common/api-error";
const schema = z.object({
  order_id: z.string().uuid(),
  question: z.string().trim().min(2).max(1000),
});
type Details = Awaited<ReturnType<OrdersService["get"]>>;
type Location = Awaited<ReturnType<TrackingService["riderPresence"]>> | null;
const intents = [
  "status",
  "delay",
  "payment",
  "pickup",
  "eta",
  "location",
] as const;
async function intent(question: string) {
  const cfg = getConfig();
  if (cfg.OLLAMA_URL)
    try {
      // The model can select an intent only. It never writes factual claims.
      const res = await fetch(cfg.OLLAMA_URL + "/api/generate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          model: cfg.OLLAMA_MODEL,
          stream: false,
          options:{num_ctx:2048,num_predict:48,temperature:0},
          format:{type:"object",properties:{topic:{type:"string",enum:intents}},required:["topic"]},
          prompt:
            "Classify this delivery question. Return a JSON object with topic selected from " +
            intents.join(", ") +
            ". Question: " +
            question,
        }),
        signal: AbortSignal.timeout(20000),
      });
      const parsed = z
        .enum(intents)
        .safeParse(JSON.parse((await res.json()).response).topic);
      if (parsed.success)
        return { topic: parsed.data, source: "ollama-intent" };
    } catch {}
  const topic = /late|delay|why/i.test(question)
    ? "delay"
    : /pay/i.test(question)
      ? "payment"
      : /pick/i.test(question)
        ? "pickup"
        : /offline|rider|where/i.test(question)
          ? "location"
          : /eta|when|time/i.test(question)
            ? "eta"
            : "status";
  return { topic, source: "deterministic-tools" };
}
@ApiBearerAuth()
@Controller("support")
export class SupportController {
  constructor(
    private orders: OrdersService,
    private tracking: TrackingService,
    private db: PrismaService,
  ) {}
  get_order_details(id: string, user: AuthUser) {
    return this.orders.get(id, user);
  }
  get_order_status_history(o: Details) {
    return o.history;
  }
  get_payment_status(o: Details) {
    return o.payment_status;
  }
  get_rider_location(o: Details) {
    return o.rider_id && !["DELIVERED", "CANCELLED"].includes(o.status)
      ? this.tracking.riderPresence(o.rider_id)
      : null;
  }
  get_delivery_eta(o: Details) {
    return this.tracking.estimateForOrder(o.id, null);
  }
  async classify_delay_reason(o: Details, rider: Location) {
    const elapsed = (at: string | null) =>
      at ? (Date.now() - Date.parse(at)) / 60000 : 0;
    if (["DELIVERED", "CANCELLED"].includes(o.status)) return "Order closed";
    if (o.payment_status !== "SUCCEEDED")
      return o.payment_status === "FAILED"
        ? "Payment failed"
        : "Payment pending";
    if (rider && !rider.online) return "Rider offline";
    if (o.status === "ACCEPTED") {
      const kitchen = await this.db.restaurant.findUniqueOrThrow({
        where: { id: o.restaurant_id },
      });
      if (elapsed(o.accepted_at) > kitchen.prepMinutes)
        return "Restaurant preparation delay";
    }
    if (o.status === "READY" && !o.rider_id) {
      const offer = await this.db.dispatchOffer.findFirst({
        where: { orderId: o.id },
        orderBy: { createdAt: "desc" },
      });
      if (
        offer?.status === "EXPIRED" ||
        (offer?.status === "PENDING" && offer.expiresAt <= new Date())
      )
        return "Offer acceptance timeout";
      if (offer?.status === "PENDING") return "Awaiting offer acceptance";
      const unavailable = await this.db.deliveryEvent.findFirst({
        where: { orderId: o.id, type: "no_supply" },
      });
      return unavailable
        ? "No rider available at last search"
        : "Insufficient evidence";
    }
    if (o.status === "READY" && elapsed(o.ready_at) > 10) return "Pickup delay";
    if (o.status === "PICKED_UP" && elapsed(o.picked_up_at) > 35)
      return "Transit delay";
    return "No delay detected";
  }
  @Roles("ADMIN")
  @Get("delays")
  async delays(@Req() req: { user: AuthUser }) {
    const counts: Record<string, number> = {};
    const { orders } = await this.orders.listFor(req.user);
    for (const o of orders.filter(
      (o) => !["DELIVERED", "CANCELLED"].includes(o.status),
    )) {
      const reason = await this.classify_delay_reason(
        o,
        await this.get_rider_location(o),
      );
      counts[reason] = (counts[reason] ?? 0) + 1;
    }
    return counts;
  }
  @Post("ask")
  async ask(@Req() req: { user: AuthUser }, @Body() raw: unknown) {
    const { order_id, question } = schema.parse(raw);
    if (!["ADMIN", "CUSTOMER"].includes(req.user.role))
      throw new ApiError(
        403,
        "FORBIDDEN",
        "Customer or admin access required.",
      );
    const o = await this.get_order_details(order_id, req.user),
      history = this.get_order_status_history(o),
      payment = this.get_payment_status(o);
    const rider = await this.get_rider_location(o),
      reason = await this.classify_delay_reason(o, rider);
    const eta = await this.get_delivery_eta(o),
      { topic, source } = await intent(question);
    const closed = ["CANCELLED", "DELIVERED"].includes(o.status);
    const facts: Record<string, string> = {
      status:
        "Order status is " + o.status.replaceAll("_", " ").toLowerCase() + ".",
      delay: reason + ".",
      payment: "Payment is " + payment?.toLowerCase() + ".",
      pickup: history.some((h) => h.to === "PICKED_UP")
        ? "Pickup recorded."
        : "No pickup recorded.",
      eta:
        !closed && eta
          ? "Estimated delivery in about " + eta.minutes + " min."
          : "",
      location: closed
        ? ""
        : !rider
          ? "No rider assigned."
          : !rider.online
            ? "No current rider signal."
            : rider.lat != null && rider.lng != null
              ? "Last rider position " +
                rider.lat.toFixed(4) +
                ", " +
                rider.lng.toFixed(4) +
                "."
              : "Location unavailable.",
    };
    const answer = [...new Set([topic, "status", "location", "eta", "delay"])]
      .map((k) => facts[k])
      .filter(Boolean)
      .join(" ");
    if (req.user.role === "CUSTOMER")
      await this.db.supportConversation.create({
        data: {
          customerId: req.user.entity_id,
          orderId: o.id,
          messages: { question, answer },
        },
      });
    return {
      answer,
      source,
      grounded: true,
      delay_reason: reason,
      tools_used: [
        "get_order_details",
        "get_order_status_history",
        "get_rider_location",
        "get_delivery_eta",
        "get_payment_status",
        "classify_delay_reason",
      ],
    };
  }
}
