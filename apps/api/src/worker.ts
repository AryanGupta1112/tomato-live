import "reflect-metadata";
import { Worker } from "bullmq";
import { PrismaClient } from "@prisma/client";
import { getConfig } from "./config";
import { createDispatchQueue, DISPATCH_QUEUE } from "./infra/queue";
import { expirePendingOffers, reserveCapacity } from "./orders/capacity";
import { RedisService } from "./infra/redis.service";

const db = new PrismaClient(),
  cfg = getConfig(),
  store = new RedisService(),
  queue = createDispatchQueue();
type JobData = { id: string; orderId: string; attempts: number; lease: string };

const minReady = () =>
  new Date(
    process.env.DEMO_BACKLOG_HOURS
      ? Date.now() - Number(process.env.DEMO_BACKLOG_HOURS) * 3600000
      : 0,
  );
async function dispatch({ id, orderId, attempts, lease }: JobData) {
  // Pre-upgrade jobs lack the lease. The relay reclaims their durable rows.
  if(!lease||!Number.isFinite(Number(lease))) return;
  await db.$transaction(async (tx) => {
    // A stale lease or duplicate delivery cannot consume the same event twice.
    await tx.$queryRaw`SELECT id FROM orders WHERE id=${orderId}::uuid FOR UPDATE`;
    const consumed = await tx.outboxEvent.updateMany({
      where: {
        id,
        status: "PENDING",
        attempts,
        availableAt: new Date(Number(lease)),
      },
      data: { status: "PUBLISHED", publishedAt: new Date() },
    });
    if (!consumed.count) return;
    const order = await tx.order.findUnique({
      where: { id: orderId },
      include: { restaurant: true },
    });
    if (!order || order.status !== "READY" || order.riderId) return;
    const [clock] = await tx.$queryRaw<
      { now: Date }[]
    >`SELECT clock_timestamp() AS now`;
    const schedule = (availableAt: Date) =>
      tx.outboxEvent.create({
        data: { type: "dispatch.requested", payload: { orderId }, availableAt },
      });
    const last = await tx.dispatchOffer.findFirst({
      where: { orderId },
      orderBy: { createdAt: "desc" },
    });
    if (last?.status === "PENDING") {
      if (last.expiresAt > clock.now) {
        await schedule(last.expiresAt);
        return;
      }
      await expirePendingOffers(tx, orderId);
    }
    if (order.readyAt && order.readyAt < minReady()) return;
    const { lat, lng } = order.restaurant;
    const nearby = (await store.client.call(
      "GEOSEARCH",
      store.key("geo:riders"),
      "FROMLONLAT",
      lng,
      lat,
      "BYRADIUS",
      cfg.DISPATCH_SEARCH_RADIUS_KM,
      "km",
      "ASC",
      "WITHDIST",
    )) as [string, string][];
    if (nearby.length) {
      const presence = await store.client.mget(
        ...nearby.map(([r]) => store.key("presence:rider:" + r)),
      );
      const candidates = nearby
        .filter((_, i) => presence[i])
        .sort(
          ([a], [b]) =>
            Number(a === last?.riderId) - Number(b === last?.riderId),
        );
      const free = await tx.rider.findMany({
        where: {
          id: { in: candidates.map(([r]) => r) },
          status: "ONLINE",
          activeCount: { lt: tx.rider.fields.capacity },
        },
        select: { id: true },
      });
      const eligible = new Set(free.map((r) => r.id));
      for (const [riderId, km] of candidates) {
        if (!eligible.has(riderId) || !(await reserveCapacity(tx, riderId)))
          continue;
        const [row] = await tx.$queryRaw<
          { expiry: Date }[]
        >`SELECT clock_timestamp()+make_interval(secs=>${cfg.DISPATCH_OFFER_TIMEOUT_SECONDS}::int) AS expiry`;
        await tx.dispatchOffer.create({
          data: {
            orderId,
            riderId,
            expiresAt: row.expiry,
            distanceM: Math.round(+km * 1000),
            score: +km,
            attempt: (last?.attempt ?? 0) + 1,
          },
        });
        await schedule(row.expiry);
        return;
      }
    }
    if (
      !(await tx.deliveryEvent.findFirst({
        where: { orderId, type: "no_supply" },
      }))
    )
      await tx.deliveryEvent.create({
        data: { orderId, type: "no_supply", payload: {} },
      });
    await tx.outboxEvent.update({
      where: { id },
      data: {
        status: "PENDING",
        attempts: 0,
        publishedAt: null,
        availableAt: new Date(
          clock.now.getTime() + 2500 + Math.random() * 1500,
        ),
      },
    });
  });
}

// Lease rows in Postgres. A crash before enqueue or loss of Redis only costs one lease.
async function relay() {
  const rows = await db.$queryRaw<JobData[]>`
 UPDATE outbox_events SET available_at=clock_timestamp()+interval '45 seconds',attempts=attempts+1
 WHERE id IN (SELECT id FROM outbox_events WHERE status='PENDING' AND attempts<10 AND type='dispatch.requested' AND available_at<=clock_timestamp()
 ORDER BY available_at LIMIT 128 FOR UPDATE SKIP LOCKED)
 RETURNING id,payload->>'orderId' AS "orderId",attempts,(extract(epoch from available_at)*1000)::bigint::text AS lease`;
  if (rows.length)
    await queue.addBulk(
      rows.map((data) => ({
        name: "dispatch",
        data,
        opts: { jobId: data.id + "-" + data.attempts + "-" + data.lease },
      })),
    );
}
async function cleanup() {
  const cutoff = Date.now() - cfg.RIDER_OFFLINE_TIMEOUT_SECONDS * 1000;
  await store.client.eval(
    `
 local ids=redis.call('ZRANGEBYSCORE',KEYS[1],'-inf',ARGV[1],'LIMIT',0,500)
 for _,id in ipairs(ids) do redis.call('ZREM',KEYS[1],id);redis.call('ZREM',KEYS[2],id) end
 return #ids`,
    2,
    store.key("seen"),
    store.key("geo:riders"),
    cutoff,
  );
  await db.$executeRaw`UPDATE outbox_events SET status='FAILED' WHERE status='PENDING' AND attempts>=10 AND available_at<=now()`;
  // Recover READY orders left without a wake-up by older workers or exhausted jobs.
  await db.$executeRaw`INSERT INTO outbox_events(id,type,payload)
 SELECT gen_random_uuid(),'dispatch.requested',jsonb_build_object('orderId',o.id) FROM orders o
 WHERE o.status='READY' AND o.rider_id IS NULL AND o.ready_at>=${minReady()} AND NOT EXISTS
 (SELECT 1 FROM outbox_events e WHERE e.status='PENDING' AND e.payload->>'orderId'=o.id::text)
 ORDER BY o.ready_at LIMIT 200 FOR UPDATE SKIP LOCKED`;
}
const worker = new Worker<JobData>(DISPATCH_QUEUE, (j) => dispatch(j.data), {
  concurrency: 6,
  prefix: cfg.BULL_PREFIX,
  connection: { url: cfg.REDIS_URL, maxRetriesPerRequest: null },
});
worker.on("error", console.error);
worker.on("failed", (job, e) =>
  console.error(JSON.stringify({ job: job?.id, error: e.message })),
);
let stopping = false;
async function loop(task: () => Promise<void>, ms: number) {
  try {
    await task();
  } catch (e) {
    console.error(e);
  }
  if (!stopping) setTimeout(() => loop(task, ms), ms).unref();
}
void loop(relay, 250);
void loop(cleanup, 15000);
process.once("SIGTERM", async () => {
  stopping = true;
  await worker.close();
  await queue.close();
  await store.onModuleDestroy();
  await db.$disconnect();
});
