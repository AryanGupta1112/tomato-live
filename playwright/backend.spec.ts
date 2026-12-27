import { test, expect } from "@playwright/test";
import { createHmac, randomUUID } from "node:crypto";
const url = (process.env.API_URL || "http://127.0.0.1:3001") + "/api/";
const secret = process.env.PAYMENT_WEBHOOK_SECRET || "whsec_aiopen_r2_test";
type Actor = { id: string; token: string };
async function request(
  route: string,
  user?: Actor,
  data?: object,
  headers = {},
  status?: number,
) {
  const r = await fetch(url + route, {
    method: data ? "POST" : "GET",
    headers: {
      "content-type": "application/json",
      ...(user ? { authorization: "Bearer " + user.token } : {}),
      ...headers,
    },
    body: JSON.stringify(data),
    signal: AbortSignal.timeout(10000),
  });
  const json = await r.json();
  if (status) expect(r.status, JSON.stringify(json)).toBe(status);
  else expect(r.ok, JSON.stringify(json)).toBeTruthy();
  return json;
}
test("roles, duplicate writes, signed payment, expiry and capacity races", async () => {
  test.setTimeout(85000);
  const near = { lat: 26.1 + Math.random(), lng: 77.2 };
  const {
    riders: [a, b],
    customers: [c, d],
    restaurants: [k],
  } = await request("eval/actors", undefined, {
    near,
    riders: 2,
    customers: 2,
    restaurants: 1,
    rider_capacity: 1,
  });
  const item = (await request("catalog/restaurants/" + k.id, c)).menu[0];
  const payload = {
    restaurant_id: k.id,
    items: [{ menu_item_id: item.id, quantity: 1 }],
    delivery_lat: near.lat + 0.01,
    delivery_lng: near.lng,
    delivery_address: "Integration test",
  };
  const key = { "Idempotency-Key": randomUUID() };
  const copies = await Promise.all(
    Array.from({ length: 8 }, () => request("orders", c, payload, key)),
  );
  expect(new Set(copies.map((o) => o.id)).size).toBe(1);
  const { id, total } = copies[0],
    path = "orders/" + id;
  await request(
    "orders",
    c,
    { ...payload, delivery_address: "Different" },
    key,
    409,
  );
  await request(path, undefined, undefined, {}, 401);
  await request(path, d, undefined, {}, 403);
  await request(path + "/track", d, undefined, {}, 403);
  await request(
    "support/ask",
    d,
    { order_id: id, question: "Where?" },
    {},
    403,
  );
  expect(
    (await request("support/ask", c, { order_id: id, question: "Why late?" }))
      .delay_reason,
  ).toBe("Payment pending");
  await request(path + "/status", c, { status: "ACCEPTED" }, {}, 403);
  await request(path + "/status", k, { status: "READY" }, {}, 409);
  await request(path + "/status", k, { status: "ACCEPTED" }, {}, 409);
  const event = {
    id: randomUUID(),
    type: "payment.succeeded",
    data: { order_id: id, amount: total },
  };
  const hook = (age = 0, token = secret, status = 200) => {
    const t = Math.floor(Date.now() / 1000) - age;
    return request(
      "payments/webhook",
      undefined,
      event,
      {
        "X-Signature":
          "t=" +
          t +
          ",v1=" +
          createHmac("sha256", token)
            .update(t + "." + JSON.stringify(event))
            .digest("hex"),
      },
      status,
    );
  };
  await hook(0, "wrong", 401);
  await hook(400, secret, 400);
  expect(
    (await Promise.all([hook(), hook()])).filter((v) => v.duplicate),
  ).toHaveLength(1);
  const rider = (u: Actor) => "riders/" + u.id;
  await request(rider(a) + "/location", a, near);
  await request(rider(b) + "/location", b, { ...near, lat: near.lat + 0.005 });
  const ready = async (order: string) => {
    for (const status of ["ACCEPTED", "READY"])
      await request("orders/" + order + "/status", k, { status });
  };
  await ready(id);
  const offers = async (u: Actor) =>
    (await request(rider(u) + "/offers", u)).offers;
  await expect
    .poll(async () => (await offers(a))[0]?.order_id, { timeout: 8000 })
    .toBe(id);
  const first = (await offers(a))[0];
  const take = (u: Actor, offer: string) =>
    rider(u) + "/offers/" + offer + "/accept";
  await expect
    .poll(async () => (await offers(b))[0]?.order_id, {
      timeout: 40000,
      intervals: [1000],
    })
    .toBe(id);
  await request(take(a, first.offer_id), a, {}, {}, 409);
  const next = (await offers(b))[0];
  const results = await Promise.all(
    Array.from({ length: 8 }, () =>
      fetch(url + take(b, next.offer_id), {
        method: "POST",
        headers: { authorization: "Bearer " + b.token },
      }).then((r) => r.status),
    ),
  );
  expect(results.filter((s) => s === 201)).toHaveLength(1);
  expect(results.filter((s) => s === 409)).toHaveLength(7);
  await request(path + "/status", c, { status: "CANCELLED" });
  await request(rider(a) + "/offline", a, {});
  const batch = await Promise.all(
    Array.from({ length: 4 }, async () => {
      const o = await request("orders", c, payload, {
        "Idempotency-Key": randomUUID(),
      });
      await request("payments/mock/complete", c, { order_id: o.id });
      await ready(o.id);
      return o.id;
    }),
  );
  await expect.poll(async () => (await offers(b)).length).toBe(1);
  await Promise.all(
    batch.map((order) =>
      request("orders/" + order + "/status", c, { status: "CANCELLED" }),
    ),
  );
  expect(await offers(a)).toHaveLength(0);
  expect(await offers(b)).toHaveLength(0);
  await request(rider(b) + "/offline", b, {});
});
