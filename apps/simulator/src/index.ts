import { setTimeout as sleep } from "node:timers/promises";
import { createHmac, randomUUID } from "node:crypto";
const args = Object.fromEntries(
  process.argv.slice(2).map((x) => x.slice(2).split("=")),
);
const riders = +(args.riders || 100),
  orders = +(args.orders || 300),
  duration = +(args.duration || 120);
const restaurants = +(args.restaurants || 10),
  customers = +(args.customers || 50),
  accept = +(args.accept ?? 1);
if (
  ![riders, orders, duration, restaurants, customers].every(
    (n) => Number.isInteger(n) && n > 0,
  ) ||
  !(accept >= 0 && accept <= 1)
)
  throw Error("Invalid counts or acceptance probability");
type Actor = { id: string; token: string; capacity: number };
const base = (process.env.API_URL || "http://127.0.0.1:3001") + "/api/";
const secret = process.env.PAYMENT_WEBHOOK_SECRET || "whsec_aiopen_r2_test";
let requests = 0,
  errors = 0,
  races = 0;
async function call(
  path: string,
  user?: Actor,
  body?: object,
  headers: Record<string, string> = {},
  conflict = false,
) {
  requests++;
  try {
    const response = await fetch(base + path, {
      method: body ? "POST" : "GET",
      body: JSON.stringify(body),
      headers: {
        "content-type": "application/json",
        ...(user ? { Authorization: "Bearer " + user.token } : {}),
        ...headers,
      },
      signal: AbortSignal.timeout(15000),
    });
    const data = await response.json();
    if (conflict && response.status === 409) return null;
    if (!response.ok)
      throw Error(path + " " + response.status + " " + data.error?.message);
    return data;
  } catch (e) {
    errors++;
    throw e;
  }
}
async function pool<T>(
  items: T[],
  fn: (item: T, i: number) => Promise<void>,
  concurrency = 12,
) {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        await fn(items[i], i);
      }
    }),
  );
}
const near = { lat: +(args.lat || 28.48), lng: +(args.lng || 77.1) };
const actors: { riders: Actor[]; restaurants: Actor[]; customers: Actor[] } =
  await call("eval/actors", undefined, {
    riders,
    restaurants,
    customers,
    near,
    rider_capacity: 2,
  });
const menus = await Promise.all(
  actors.restaurants.map(
    async (a) => (await call("catalog/restaurants/" + a.id, a)).menu[0].id,
  ),
);
const created = new Set<string>(),
  ignored = new Set<string>(),
  assigned = new Set<string>();
const run = randomUUID();
const status = (a: Actor, id: string, status: string) =>
  call("orders/" + id + "/status", a, { status });
const coord = () => Math.random() * 0.016 - 0.008;
async function place(i: number) {
  const j = i % restaurants,
    k = actors.restaurants[j],
    c = actors.customers[i % customers];
  const body = {
    restaurant_id: k.id,
    items: [{ menu_item_id: menus[j], quantity: 1 }],
    delivery_address: "Run " + run,
    delivery_lat: near.lat + coord(),
    delivery_lng: near.lng + coord(),
  };
  const submit = () =>
    call("orders", c, body, { "Idempotency-Key": run + "-" + i });
  const [o, duplicate] = await Promise.all([
    submit(),
    i % 20 === 0 ? submit() : null,
  ]);
  if (duplicate && o.id !== duplicate.id) throw Error("Idempotency violated");
  created.add(o.id);
  const payment = {
    id: randomUUID(),
    type: "payment.succeeded",
    data: { order_id: o.id, amount: o.total },
  };
  const t = Math.floor(Date.now() / 1000);
  const sig = createHmac("sha256", secret)
    .update(t + "." + JSON.stringify(payment))
    .digest("hex");
  await call("payments/webhook", undefined, payment, {
    "X-Signature": "t=" + t + ",v1=" + sig,
  });
  await status(k, o.id, "ACCEPTED");
  await sleep(Math.random() * 500);
  await status(k, o.id, "READY");
}
const points = actors.riders.map(() => ({
  lat: near.lat + coord(),
  lng: near.lng + coord(),
}));
async function ping(a: Actor, i: number) {
  if (i < Number(args.disconnect || 0) && Date.now() - start > 10000) return;
  const p = points[i];
  p.lat = near.lat + Math.max(-.012,Math.min(.012,p.lat-near.lat+coord()/8));
  p.lng = near.lng + Math.max(-.012,Math.min(.012,p.lng-near.lng+coord()/8));
  await call("riders/" + a.id + "/location", a, p);
}
const tasks: Promise<void>[] = [];
let delivered = 0;
async function serve(a: Actor, i: number) {
  const path = "riders/" + a.id + "/offers";
  const { offers } = await call(path, a);
  for (const { offer_id, order_id } of offers) {
    if (!created.has(order_id) || ignored.has(offer_id)) continue;
    if (Math.random() > accept) {
      ignored.add(offer_id);
      continue;
    }
    const take = () => call(path + "/" + offer_id + "/accept", a, {}, {}, true);
    const race = i % 10 === 0;
    const accepted = (await Promise.all([take(), race ? take() : null])).filter(
      Boolean,
    );
    if (!accepted.length) continue;
    if (accepted.length > 1 || assigned.has(order_id))
      throw Error("Duplicate acceptance");
    if (race) races++;
    assigned.add(order_id);
    tasks.push(
      (async () => {
        await sleep(750);
        await status(a, order_id, "PICKED_UP");
        await sleep(Math.min(5500, duration * 100));
        await status(a, order_id, "DELIVERED");
        delivered++;
      })().catch((e) => {
        console.error(e);
        process.exitCode = 1;
      }),
    );
  }
}
const start = Date.now(),
  end = start + duration * 1000;
await pool(actors.riders, ping);
async function repeat(interval: number, fn: typeof ping) {
  let next = Date.now() + (fn === ping ? interval : 0);
  while (next < end) {
    await sleep(Math.max(0, next - Date.now()));
    await pool(actors.riders, fn);
    next = Math.max(next + interval, Date.now());
  }
}
const steady = args.steady === 'true';
const log = setInterval(
  () =>
    console.log({
      created: created.size,
      assigned: assigned.size,
      delivered,
      errors,
    }),
  15000,
);
try {
  await Promise.all([
    repeat(5000, ping),
    repeat(2000, serve),
    pool(
      Array.from({ length: orders }, (_, i) => i),
      async (i) => {
        await sleep(
          Math.max(
            0,
            start +
              (steady ? i*Math.max(0,duration-20)*1000/orders : (Math.floor(i / 10) * duration * 650) / Math.ceil(orders / 10)) -
              Date.now(),
          ),
        );
        await place(i);
      },
      10,
    ),
    sleep(Math.max(0, end - Date.now())),
  ]);
  await Promise.all(tasks);
} finally {
  clearInterval(log);
}
type Result = {
  id: string;
  status: string;
  readyAt: string;
  offers: { status: string }[];
  assignment: {
    riderId: string;
    assignedAt: string;
    releasedAt: string | null;
  } | null;
};
const results: Result[] = (
  await Promise.all(actors.restaurants.map((a) => call("eval/results", a)))
).flat();
const latencies: number[] = [],
  events = new Map<string, [number, number][]>();
let duplicate = 0,
  expired = 0,
  violations = 0;
for (const row of results) {
  duplicate += Math.max(
    0,
    row.offers.filter((o) => o.status === "ACCEPTED").length - 1,
  );
  expired += row.offers.filter((o) => o.status === "EXPIRED").length;
  const a = row.assignment;
  if (!a) continue;
  latencies.push(Date.parse(a.assignedAt) - Date.parse(row.readyAt));
  const timeline = events.get(a.riderId) || [];
  timeline.push([Date.parse(a.assignedAt), 1]);
  if (a.releasedAt) timeline.push([Date.parse(a.releasedAt), -1]);
  events.set(a.riderId, timeline);
}
for (const [id, timeline] of events) {
  let occupancy = 0;
  const capacity = actors.riders.find((a) => a.id === id)?.capacity;
  if (!capacity)
    throw Error("External rider involved. Use an isolated location.");
  for (const [, delta] of timeline.sort(([a, x], [b, y]) => a - b || x - y)) {
    occupancy += delta;
    if (occupancy > capacity) violations++;
  }
}
latencies.sort((a, b) => a - b);
const completed = results.filter(
  (r) => r.status === "DELIVERED" && r.assignment?.releasedAt,
).length;
console.log(
  JSON.stringify(
    {
      run,
      riders,
      total_orders: results.length,
      delivered: completed,
      successful_assignments: latencies.length,
      unassigned_orders: results.length - latencies.length,
      duplicate_assignments: duplicate,
      capacity_violations: violations,
      expired_offers: expired,
      acceptance_races: races,
      average_dispatch_ms: latencies.length
        ? Math.round(latencies.reduce((s, v) => s + v, 0) / latencies.length)
        : null,
      p95_dispatch_ms:
        latencies[Math.ceil(latencies.length * 0.95) - 1] ?? null,
      requests,
      errors,
      api_error_rate: errors / requests,
      duration_seconds: (Date.now() - start) / 1000,
    },
    null,
    2,
  ),
);
if (violations || duplicate || errors || completed !== orders)
  process.exitCode = 1;
