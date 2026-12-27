import { Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import Redis from "ioredis";
import { ApiError } from "../common/api-error";
import { etaFromMeters, EtaEstimate, haversineMeters } from "../common/geo";
import { orderInclude, presentOrder } from "../common/order-presenter";
import { getConfig } from "../config";
import { PrismaService } from "../infra/prisma.service";
import { RedisService } from "../infra/redis.service";
import { AuthUser } from "../auth/auth.types";
import { UserRole } from "@prisma/client";

type Point = { lat: number; lng: number };

@Injectable()
export class TrackingService implements OnModuleInit, OnModuleDestroy {
  private subscriber: Redis | null = null;
  private readonly listeners = new Map<string, Set<(event: unknown) => void>>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  async onModuleInit() {
    this.subscriber = this.redis.duplicate();
    await this.subscriber.psubscribe(this.redis.key("track:*"));
    this.subscriber.on("pmessage", (_pattern, channel, message) => {
      const orderId = channel.slice(this.redis.key("track:").length);
      const listeners = this.listeners.get(orderId);
      if (!listeners) return;
      try {
        const event = JSON.parse(message) as unknown;
        for (const listener of listeners) listener(event);
      } catch {
        return;
      }
    });
  }

  async onModuleDestroy() {
    await this.subscriber?.quit();
  }

  subscribe(orderId: string, listener: (event: unknown) => void) {
    let set = this.listeners.get(orderId);
    if (!set) {
      set = new Set();
      this.listeners.set(orderId, set);
    }
    set.add(listener);
    return () => {
      set?.delete(listener);
      if (set && set.size === 0) this.listeners.delete(orderId);
    };
  }

  async publish(orderId: string, event: unknown) {
    await this.redis.client.publish(this.redis.key(`track:${orderId}`), JSON.stringify(event));
  }

  async buildSnapshot(orderId: string, user: AuthUser) {
    const order = await this.loadAuthorized(orderId, user);
    const eta = await this.estimate(
      {
        id: order.id,
        status: order.status,
        riderId: order.riderId,
        prepMinutes: order.restaurant?.prepMinutes ?? 0,
        restaurant: { lat: order.restaurant?.lat ?? order.deliveryLat, lng: order.restaurant?.lng ?? order.deliveryLng },
        drop: { lat: order.deliveryLat, lng: order.deliveryLng },
        readyAt: order.readyAt?.toISOString() ?? null,
        assignment: order.assignment
          ? { riderId: order.assignment.riderId, assignedAt: order.assignment.assignedAt.toISOString() }
          : null,
      },
      null,
    );
    const rider = order.riderId ? await this.riderPresence(order.riderId) : null;
    return {
      type: "snapshot",
      order: presentOrder(order),
      eta,
      rider,
      assignment: order.assignment
        ? { rider_id: order.assignment.riderId, assigned_at: order.assignment.assignedAt.toISOString() }
        : null,
    };
  }

  async estimateForOrder(orderId: string, riderPoint: Point | null) {
    const order = await this.cachedEnds(orderId);
    if (!order) return null;
    return this.estimate(order, riderPoint);
  }

  async riderPresence(riderId: string) {
    const positions = await this.redis.client.geopos(this.redis.key("geo:riders"), riderId);
    const presence = await this.redis.client.get(this.redis.key(`presence:rider:${riderId}`));
    const pair = positions?.[0];
    return {
      id: riderId,
      lng: pair?.[0] != null ? Number(pair[0]) : null,
      lat: pair?.[1] != null ? Number(pair[1]) : null,
      online: Boolean(presence),
      last_seen: presence ? new Date(Number(presence)).toISOString() : null,
    };
  }

  private async loadAuthorized(orderId: string, user: AuthUser) {
    if (!/^[0-9a-f-]{36}$/i.test(orderId)) throw new ApiError(404, "NOT_FOUND", "Order not found.");
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: { ...orderInclude, assignment: true, rider: true },
    });
    if (!order) throw new ApiError(404, "NOT_FOUND", "Order not found.");
    if (user.role === UserRole.ADMIN) return order;
    if (user.role === UserRole.CUSTOMER && user.entity_id === order.customerId) return order;
    if (user.role === UserRole.RESTAURANT && user.entity_id === order.restaurantId) return order;
    if (user.role === UserRole.RIDER && user.entity_id === order.riderId) {
      return order;
    }
    throw new ApiError(403, "FORBIDDEN", "You cannot subscribe to this order.");
  }

  private async cachedEnds(orderId: string) {
    const cacheKey = this.redis.key(`order:ends:${orderId}`);
    const cached = await this.redis.client.get(cacheKey);
    if (cached) return JSON.parse(cached) as Ends;
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: { restaurant: true, assignment: true },
    });
    if (!order) return null;
    const ends: Ends = {
      id: order.id,
      status: order.status,
      riderId: order.riderId,
      prepMinutes: order.restaurant.prepMinutes,
      restaurant: { lat: order.restaurant.lat, lng: order.restaurant.lng },
      drop: { lat: order.deliveryLat, lng: order.deliveryLng },
      readyAt: order.readyAt?.toISOString() ?? null,
      assignment: order.assignment ? { riderId: order.assignment.riderId, assignedAt: order.assignment.assignedAt.toISOString() } : null,
    };
    await this.redis.client.set(cacheKey, JSON.stringify(ends), "EX", 120);
    return ends;
  }

  private async estimate(order: Ends, riderOverride: Point | null): Promise<EtaEstimate> {
    const cfg = getConfig();
    if (order.status === "DELIVERED" || order.status === "CANCELLED") {
      return { minutes: 0, distance_m: 0, method: "haversine_adjusted", note: "The order is complete." };
    }
    const drop = order.drop;
    const restaurant = order.restaurant;
    let rider = riderOverride;
    if (!rider && order.riderId) {
      const presence = await this.riderPresence(order.riderId);
      if (presence.lat != null && presence.lng != null) rider = { lat: presence.lat, lng: presence.lng };
    }
    const prep = order.status === "PLACED" || order.status === "ACCEPTED" ? order.prepMinutes : 0;
    let meters = 0;
    if (order.status === "PICKED_UP" && rider) meters = haversineMeters(rider.lat, rider.lng, drop.lat, drop.lng);
    else if (rider) {
      meters =
        haversineMeters(rider.lat, rider.lng, restaurant.lat, restaurant.lng) +
        haversineMeters(restaurant.lat, restaurant.lng, drop.lat, drop.lng);
    } else meters = haversineMeters(restaurant.lat, restaurant.lng, drop.lat, drop.lng);

    const routed = await this.roadSeconds(rider && order.status === "PICKED_UP" ? rider : rider ?? restaurant, order.status === "PICKED_UP" ? drop : restaurant, drop, order.status);
    if (routed) {
      return {
        minutes: Math.max(1, Math.round(routed.seconds / 60) + prep),
        distance_m: Math.round(routed.meters),
        method: "road_routing",
        note: "Road duration comes from the configured routing provider and can fall back to a haversine estimate. It is not a live navigation instruction.",
      };
    }
    const eta = etaFromMeters(meters, cfg.ETA_SPEED_KMH, cfg.ETA_ROAD_FACTOR);
    eta.minutes += prep;
    return eta;
  }

  private async roadSeconds(from: Point, via: Point, drop: Point, status: string) {
    const base = getConfig().ROUTING_PROVIDER_URL;
    if (!base) return null;
    try {
      const target = status === "PICKED_UP" ? drop : via;
      const first = await this.route(base, from, target);
      if (!first) return null;
      if (status === "PICKED_UP") return first;
      const second = await this.route(base, via, drop);
      if (!second) return null;
      return { meters: first.meters + second.meters, seconds: first.seconds + second.seconds };
    } catch {
      return null;
    }
  }

  private async route(base: string, a: Point, b: Point) {
    const url = `${base.replace(/\/$/, "")}/route/v1/driving/${a.lng},${a.lat};${b.lng},${b.lat}?overview=false`;
    const response = await fetch(url, { signal: AbortSignal.timeout(1500) });
    if (!response.ok) return null;
    const json = (await response.json()) as { routes?: Array<{ distance?: number; duration?: number }> };
    const route = json.routes?.[0];
    if (!route || typeof route.distance !== "number" || typeof route.duration !== "number") return null;
    return { meters: route.distance, seconds: route.duration };
  }
}

type Ends = {
  id: string;
  status: string;
  riderId: string | null;
  prepMinutes: number;
  restaurant: Point;
  drop: Point;
  readyAt: string | null;
  assignment: { riderId: string; assignedAt: string } | null;
};
