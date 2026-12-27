function iso(value: Date | string | null | undefined) {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString();
}

export function presentOrder(order: {
  id: string;
  status: string;
  total: number;
  currency?: string;
  paymentStatus?: string;
  customerId?: string;
  restaurantId?: string;
  riderId?: string | null;
  deliveryAddress?: string;
  deliveryLat?: number;
  deliveryLng?: number;
  placedAt?: Date;
  acceptedAt?: Date | null;
  readyAt?: Date | null;
  pickedUpAt?: Date | null;
  deliveredAt?: Date | null;
  cancelledAt?: Date | null;
  cancelReason?: string | null;
  items?: Array<{
    id: string;
    menuItemId: string;
    name: string;
    quantity: number;
    unitPrice: number;
  }>;
  history?: Array<{
    fromStatus: string | null;
    toStatus: string;
    actorRole: string | null;
    reason: string | null;
    createdAt: Date;
  }>;
  restaurant?: { id: string; name: string; lat: number; lng: number; address: string; prepMinutes?: number } | null;
}) {
  return {
    id: order.id,
    status: order.status,
    total: order.total,
    currency: order.currency ?? "INR",
    payment_status: order.paymentStatus,
    customer_id: order.customerId,
    restaurant_id: order.restaurantId,
    rider_id: order.riderId ?? null,
    delivery_address: order.deliveryAddress,
    delivery_lat: order.deliveryLat,
    delivery_lng: order.deliveryLng,
    placed_at: iso(order.placedAt),
    accepted_at: iso(order.acceptedAt),
    ready_at: iso(order.readyAt),
    picked_up_at: iso(order.pickedUpAt),
    delivered_at: iso(order.deliveredAt),
    cancelled_at: iso(order.cancelledAt),
    cancel_reason: order.cancelReason ?? null,
    restaurant: order.restaurant
      ? {
          id: order.restaurant.id,
          name: order.restaurant.name,
          lat: order.restaurant.lat,
          lng: order.restaurant.lng,
          address: order.restaurant.address,
        }
      : undefined,
    items: (order.items ?? []).map((item) => ({
      id: item.id,
      menu_item_id: item.menuItemId,
      name: item.name,
      quantity: item.quantity,
      unit_price: item.unitPrice,
    })),
    history: (order.history ?? []).map((row) => ({
      from: row.fromStatus,
      to: row.toStatus,
      actor_role: row.actorRole,
      reason: row.reason,
      at: iso(row.createdAt),
    })),
  };
}

export const orderInclude = {
  items: true,
  history: { orderBy: { createdAt: "asc" as const } },
  restaurant: { select: { id: true, name: true, lat: true, lng: true, address: true, prepMinutes: true } },
};
