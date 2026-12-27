import { Prisma } from "@prisma/client";

type Tx = Prisma.TransactionClient;

export async function reserveCapacity(tx: Tx, riderId: string) {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    UPDATE riders
    SET active_count = active_count + 1
    WHERE id = ${riderId}::uuid
      AND active_count < capacity
      AND status = 'ONLINE'::"RiderStatus"
    RETURNING id
  `;
  return rows.length > 0;
}

export async function releaseCapacity(tx: Tx, riderId: string) {
  await tx.$queryRaw`
    UPDATE riders
    SET active_count = active_count - 1
    WHERE id = ${riderId}::uuid AND active_count > 0
    RETURNING id
  `;
}

export async function expirePendingOffers(tx: Tx, orderId: string) {
  const rows = await tx.$queryRaw<{ rider_id: string }[]>`
    UPDATE dispatch_offers
    SET status = 'EXPIRED'::"OfferStatus", resolved_at = NOW()
    WHERE order_id = ${orderId}::uuid AND status = 'PENDING'::"OfferStatus"
    RETURNING rider_id
  `;
  for (const row of rows) await releaseCapacity(tx, row.rider_id);
  return rows.map((row) => row.rider_id);
}

export async function releaseAssignment(tx: Tx, orderId: string) {
  const rows = await tx.$queryRaw<{ rider_id: string }[]>`
    UPDATE assignments
    SET released_at = NOW()
    WHERE order_id = ${orderId}::uuid AND released_at IS NULL
    RETURNING rider_id
  `;
  if (rows[0]) await releaseCapacity(tx, rows[0].rider_id);
  return rows[0]?.rider_id ?? null;
}
