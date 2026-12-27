import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { api, base, Order, short, done } from "./api";
export const CityMap = dynamic(() => import("./map"), { ssr: false });
type Kitchen = {
  id: string;
  name: string;
  cuisine: string;
  menu: { id: string; name: string; price: number }[];
};
export function Shop({ checkout }: { checkout: boolean }) {
  const [shops, set] = useState<Kitchen[]>([]),
    [error, fail] = useState("Loading menus…"),
    [busy, wait] = useState(false);
  const [cart, update] = useState<Record<string, number>>(() =>
    JSON.parse(sessionStorage.cart || "{}"),
  );
  useEffect(() => {
    api("catalog/restaurants")
      .then((d) => {
        set(d.restaurants);
        fail("");
      })
      .catch((e) => fail(e.message));
  }, []);
  const active = shops.find((s) => s.menu.some((m) => cart[m.id]));
  const total =
    active?.menu.reduce((sum, m) => sum + (cart[m.id] || 0) * m.price, 0) || 0;
  return (
    <>
      {error && <p role="alert">{error}</p>}
      {!error && !shops.length && <p>No restaurants available.</p>}
      {shops
        .filter((s) => !checkout || s === active)
        .map((s) => (
          <section key={s.id}>
            <small>{s.cuisine}</small>
            <h2>{s.name}</h2>
            {s.menu
              .filter((m) => !checkout || cart[m.id])
              .map((m) => (
                <div className="row" key={m.id}>
                  <b>
                    {m.name} · ₹{m.price}
                  </b>
                  <label>
                    Quantity{" "}
                    <input
                      type="number"
                      min="0"
                      max="20"
                      disabled={busy || (!!active && active !== s)}
                      value={cart[m.id] || 0}
                      onChange={(e) => {
                        if (!e.target.validity.valid) return;
                        const next = {
                          ...cart,
                          [m.id]: Number(e.target.value),
                        };
                        sessionStorage.cart = JSON.stringify(next);
                        update(next);
                      }}
                    />
                  </label>
                </div>
              ))}
          </section>
        ))}
      {active && !checkout && (
        <a className="btn" href="/customer/checkout">
          Checkout · ₹{total}
        </a>
      )}
      {checkout &&
        (!active ? (
          <a href="/customer">Browse menu</a>
        ) : (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              wait(true);
              const fields = Object.fromEntries(new FormData(e.currentTarget));
              const body = {
                restaurant_id: active.id,
                items: active.menu
                  .filter((m) => cart[m.id])
                  .map((m) => ({ menu_item_id: m.id, quantity: cart[m.id] })),
                delivery_address: fields.address,
                delivery_lat: Number(fields.lat),
                delivery_lng: Number(fields.lng),
              };
              if (sessionStorage.payload !== JSON.stringify(body)) {
                sessionStorage.payload = JSON.stringify(body);
                sessionStorage.orderKey = crypto.randomUUID();
              }
              try {
                const order = await api(
                  "orders",
                  body,
                  sessionStorage.orderKey,
                );
                delete sessionStorage.cart;
                delete sessionStorage.payload;
                location.assign("/customer/orders/" + order.id);
              } catch (e) {
                fail((e as Error).message);
                wait(false);
              }
            }}
          >
            <h2>Delivery details</h2>
            <label>
              Address
              <input name="address" required minLength={3} maxLength={300} />
            </label>
            <label>
              Latitude
              <input
                required
                name="lat"
                type="number"
                step="any"
                min="-90"
                max="90"
                defaultValue="28.62"
              />
            </label>
            <label>
              Longitude
              <input
                required
                name="lng"
                type="number"
                step="any"
                min="-180"
                max="180"
                defaultValue="77.21"
              />
            </label>
            <button disabled={busy}>Place order · ₹{total}</button>
          </form>
        ))}
    </>
  );
}
export function Track({ id }: { id: string }) {
  const [order, set] = useState<Order>(),
    [eta, estimate] = useState<number>(),
    [rider, locate] = useState<{
      lat: number | null;
      lng: number | null;
      online: boolean;
    }>(),
    [message, show] = useState("Connecting…");
  useEffect(() => {
    const abort = new AbortController();
    async function connect() {
      while (!abort.signal.aborted) {
        try {
          const res = await fetch(base + "orders/" + id + "/track", {
            headers: { Authorization: "Bearer " + sessionStorage.token },
            signal: abort.signal,
          });
          if (res.status === 401) {
            sessionStorage.removeItem("token");
            location.reload();
            return;
          }
          if (res.status === 403 || res.status === 404) {
            show("This order is unavailable.");
            return;
          }
          if (!res.ok || !res.body) throw Error();
          const reader = res.body
            .pipeThrough(new TextDecoderStream())
            .getReader();
          show("");
          let buffer = "";
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            buffer += value;
            const blocks = buffer.split("\n\n");
            buffer = blocks.pop()!;
            for (const block of blocks) {
              const data = block
                .split("\n")
                .find((line) => line.startsWith("data:"));
              if (!data) continue;
              const d = JSON.parse(data.slice(5));
              if (d.order) set(d.order);
              if (d.rider) locate(d.rider);
              if (d.eta) estimate(d.eta.minutes);
              if (d.type === "assignment")
                set((old) => (old ? { ...old, rider_id: d.rider_id } : old));
              if (["DELIVERED", "CANCELLED"].includes(d.order?.status)) {
                await reader.cancel();
                return;
              }
            }
          }
        } catch {
          if (abort.signal.aborted) return;
        }
        show("Reconnecting…");
        await new Promise((resolve) => setTimeout(resolve, 3000));
      }
    }
    void connect();
    return () => abort.abort();
  }, [id]);
  if (!order) return <p>{message || "Loading order…"}</p>;
  const points: [number, number, string][] = [
    [order.restaurant.lat, order.restaurant.lng, order.restaurant.name],
    [order.delivery_lat, order.delivery_lng, "Drop-off"],
  ];
  if (rider?.lat != null && rider.lng != null)
    points.push([rider.lat, rider.lng, "Rider"]);
  return (
    <section>
      <small>
        {short(id)} · ₹{order.total}
      </small>
      <h2>{order.status.replaceAll("_", " ")}</h2>
      {message && <p role="alert">{message}</p>}
      {order.payment_status !== "SUCCEEDED" && order.status === "PLACED" && (
        <button
          onClick={() =>
            api("payments/mock/complete", { order_id: id })
              .then(() => location.reload())
              .catch((e) => show(e.message))
          }
        >
          Complete mock payment
        </button>
      )}
      <p>Payment · {order.payment_status}</p>
      {!done(order) && (
        <p>
          {order.rider_id
            ? rider?.online
              ? "Rider online"
              : "Awaiting rider location"
            : "Awaiting assignment"}{" "}
          {eta != null && " · Estimated " + eta + " min"}
        </p>
      )}
      <CityMap
        points={points}
        route={!done(order)}
        picked={order.status === "PICKED_UP"}
      />
      <p>Dashed lines show approximate legs, not street directions.</p>
      <p>
        {order.restaurant.name} → {order.delivery_address}
      </p>
      {order.history.map((h) => (
        <div className="row" key={h.to}>
          {h.to.replaceAll("_", " ")}
          <time>{new Date(h.at).toLocaleTimeString()}</time>
        </div>
      ))}
      <a href={"/customer/support?order=" + id}>Ask about this order →</a>
    </section>
  );
}
