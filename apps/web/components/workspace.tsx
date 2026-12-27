"use client";
import { useState, useEffect } from "react";
import { usePathname } from "next/navigation";
import { api, Order, short, done } from "./api";
import { Shop, Track, CityMap } from "./customer";
const sections = {
  customer: ["orders", "checkout", "support"],
  restaurant: ["orders", "analytics"],
  rider: ["offers", "deliveries"],
  admin: [
    "live-map",
    "orders",
    "riders",
    "dispatch",
    "analytics",
    "support",
    "simulator",
  ],
};
type Rider = {
  id: string;
  online: boolean;
  capacity: number;
  activeCount: number;
  lat: number | null;
  lng: number | null;
};
type Offer = { offer_id: string; order_id: string; expires_at: string };
type User = { role: string; entity_id: string; name: string };
export default function Workspace({ role }: { role: keyof typeof sections }) {
  const [user, login] = useState<User | null>(),
    [register, signup] = useState(false),
    [error, fail] = useState(""),
    [busy, wait] = useState(false);
  const [, , tab = "", id] = usePathname().split("/");
  const [orders, set] = useState<Order[]>(),
    [offers, receive] = useState<Offer[]>([]),
    [fleet, list] = useState<Rider[]>([]),
    [online, toggle] = useState(false),
    [gps, useGps] = useState(false),
    [position, setPosition] = useState<[number, number] | null>(null),
    [delays, setDelays] = useState<Record<string, number>>({}),
    [answer, say] = useState("");
  const rider = "riders/" + user?.entity_id;
  const authorized = user?.role === role.toUpperCase();
  function report(e: Error) {
    fail(
      e.message === "Failed to fetch"
        ? "API unavailable. Check the connection and retry."
        : e.message,
    );
  }
  async function refresh() {
    const data = await api("orders");
    set(data.orders);
    if (role === "admin") {
      list(await api("riders"));
      if (tab === "analytics") setDelays(await api("support/delays"));
    }
    if (role === "rider")
      receive((await api(rider + "/offers?details=1")).offers);
  }
  useEffect(() => {
    if (!sessionStorage.token) {
      login(null);
      return;
    }
    api("auth/me")
      .then((d) => login(d.user))
      .catch((e) => {
        report(e);
        login(null);
      });
  }, []);
  useEffect(() => {
    if (!authorized) return;
    const poll = () => refresh().catch(report);
    poll();
    const timer = setInterval(poll, role === "rider" ? 2000 : 5000);
    return () => clearInterval(timer);
  }, [authorized]);
  useEffect(() => {
    if (!online) return;
    let stopped = false,
      requesting = false;
    const send = (lat: number, lng: number) => {
      if (stopped) return;
      setPosition([lat, lng]);
      api(rider + "/location", { lat, lng }).catch((e) => {
        toggle(false);
        report(e);
      });
    };
    const ping = () => {
      if (!gps) return send(28.6315, 77.2167);
      if (requesting) return;
      if (!navigator.geolocation) {
        toggle(false);
        fail("Device GPS requires HTTPS or localhost.");
        return;
      }
      requesting = true;
      navigator.geolocation.getCurrentPosition(
        (p) => {
          requesting = false;
          send(p.coords.latitude, p.coords.longitude);
        },
        (e) => {
          if (!stopped) {
            toggle(false);
            fail(e.message);
          }
        },
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 4000 },
      );
    };
    ping();
    const timer = setInterval(ping, 5000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [online, gps]);
  async function act(path: string, body = {}) {
    wait(true);
    fail("");
    try {
      await api(path, body);
      await refresh();
    } catch (e) {
      report(e as Error);
    } finally {
      wait(false);
    }
  }
  const header = (
    <header>
      <a href="/">
        <strong>
          Tomato <em>Live</em>
        </strong>
      </a>
      {user && (
        <button
          className="quiet"
          onClick={() => {
            sessionStorage.clear();
            location.assign("/");
          }}
        >
          Sign out
        </button>
      )}
    </header>
  );
  if (!authorized)
    return (
      <main>
        {header}
        <section className="login">
          <small>{role} workspace</small>
          <h1>{register ? "Create account" : "Sign in"}</h1>
          {user === undefined ? (
            <p>Checking session…</p>
          ) : user ? (
            <p>
              Signed in as {user.name}.{" "}
              <a href={"/" + user.role.toLowerCase()}>Return to workspace</a> or
              sign out to change roles.
            </p>
          ) : (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const data = Object.fromEntries(new FormData(e.currentTarget));
                wait(true);
                fail("");
                try {
                  const d = await api(
                    register ? "auth/register" : "auth/login",
                    data,
                  );
                  sessionStorage.token = d.access_token;
                  if (d.user.role !== role.toUpperCase())
                    location.assign("/" + d.user.role.toLowerCase());
                  else login(d.user);
                } catch (e) {
                  report(e as Error);
                } finally {
                  wait(false);
                }
              }}
            >
              {register && (
                <label>
                  Name
                  <input name="name" required minLength={2} />
                </label>
              )}
              <label>
                Email
                <input
                  name="email"
                  required
                  type="email"
                  autoComplete="username"
                />
              </label>
              <label>
                Password
                <input
                  type="password"
                  name="password"
                  required
                  minLength={8}
                  autoComplete={register ? "new-password" : "current-password"}
                />
              </label>
              <button disabled={busy}>
                {register ? "Register" : "Sign in"}
              </button>
              {role === "customer" && (
                <button
                  type="button"
                  className="quiet"
                  onClick={() => signup(!register)}
                >
                  {register ? "Back to sign in" : "Create account"}
                </button>
              )}
            </form>
          )}
          {error && <p role="alert">{error}</p>}
        </section>
      </main>
    );
  const recent = orders || [],
    active = recent.filter((o) => !done(o)),
    prepared = recent.filter((o) => o.ready_at && o.accepted_at);
  const rows = recent.filter((o) =>
    tab === "dispatch"
      ? o.status === "READY"
      : role === "restaurant"
        ? o.payment_status === "SUCCEEDED"
        : role === "rider" && tab !== "deliveries"
          ? !done(o)
          : true,
  );
  const feed = (
    <>
      {!rows.length && <section>No matching orders yet.</section>}
      {rows.map((o) => {
        const next =
          role === "restaurant"
            ? (
                { PLACED: "ACCEPTED", ACCEPTED: "READY" } as Record<
                  string,
                  string
                >
              )[o.status]
            : role === "rider"
              ? (
                  { READY: "PICKED_UP", PICKED_UP: "DELIVERED" } as Record<
                    string,
                    string
                  >
                )[o.status]
              : null;
        return (
          <section key={o.id}>
            <div className="row">
              <b>
                {short(o.id)} · ₹{o.total}
              </b>
              <small>{o.status.replaceAll("_", " ")}</small>
            </div>
            <h2>
              {o.items.map((i) => i.quantity + " × " + i.name).join(", ")}
            </h2>
            <p>
              {o.restaurant.name} → {o.delivery_address}
            </p>
            <p>
              {o.rider_id ? "Rider " + short(o.rider_id) : "No rider assigned"}{" "}
              · Payment {o.payment_status.toLowerCase()}
            </p>
            {next && (
              <button
                disabled={busy}
                onClick={() =>
                  act("orders/" + o.id + "/status", { status: next })
                }
              >
                {
                  {
                    ACCEPTED: "Accept order",
                    READY: "Mark ready",
                    PICKED_UP: "Pick up",
                    DELIVERED: "Mark delivered",
                  }[next]
                }
              </button>
            )}
            {role === "customer" && (
              <a href={"/customer/orders/" + o.id}>Track order →</a>
            )}
          </section>
        );
      })}
    </>
  );
  const stats = (
    <div className="grid">
      {[
        ["Recent orders", recent.length],
        ["Active", active.length],
        ["Delivered", recent.filter((o) => o.status === "DELIVERED").length],
        [
          "Awaiting rider",
          active.filter((o) => o.status === "READY" && !o.rider_id).length,
        ],
      ].map(([title, n]) => (
        <section key={title}>
          {title}
          <h2>{n}</h2>
        </section>
      ))}
    </div>
  );
  const support = (
    <section>
      <h2>Order status assistant</h2>
      <p>Answers use the latest recorded order status.</p>
      {recent.length ? (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            say("");
            try {
              say(
                (
                  await api(
                    "support/ask",
                    Object.fromEntries(new FormData(e.currentTarget)),
                  )
                ).answer,
              );
            } catch (e) {
              report(e as Error);
            }
          }}
        >
          <label>
            Order
            <select
              name="order_id"
              defaultValue={
                new URLSearchParams(location.search).get("order") ||
                recent[0].id
              }
            >
              {recent.map((o) => (
                <option value={o.id} key={o.id}>
                  {short(o.id)} · {o.restaurant.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Question
            <input name="question" required minLength={2} maxLength={1000} />
          </label>
          <button>Ask</button>
          <p role="status">{answer}</p>
        </form>
      ) : (
        "Place an order to get support."
      )}
    </section>
  );
  const trips = active.flatMap<[number, number, string]>((o) => [
    [o.restaurant.lat, o.restaurant.lng, o.restaurant.name],
    [o.delivery_lat, o.delivery_lng, short(o.id)],
  ]);
  const title = tab
    ? tab.replace("-", " ")
    : {
        customer: "Explore the menu",
        restaurant: "Kitchen queue",
        rider: "Rider station",
        admin: "Operations",
      }[role];
  return (
    <main>
      {header}
      <nav>
        {["", ...sections[role]].map((s) => (
          <a
            key={s}
            aria-current={tab === s ? "page" : undefined}
            href={"/" + role + (s ? "/" + s : "")}
          >
            {s.replace("-", " ") || "Overview"}
          </a>
        ))}
      </nav>
      <div className="row">
        <div>
          <small>
            {role} · {user?.name}
          </small>
          <h1>{id ? "Order tracking" : title}</h1>
        </div>
        <button
          className="quiet"
          onClick={() => {
            fail("");
            refresh().catch(report);
          }}
        >
          Refresh
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {!orders ? (
        <section>Loading workspace…</section>
      ) : tab === "support" ? (
        support
      ) : role === "customer" ? (
        id ? (
          <Track id={id} />
        ) : tab === "orders" ? (
          feed
        ) : (
          <Shop checkout={tab === "checkout"} />
        )
      ) : (
        <>
          <p>
            Latest {recent.length} orders · up to 100 · auto-refresh enabled
          </p>
          {(!tab || tab === "analytics") && stats}
          {tab === "analytics" ? (
            <section>
              {role === "admin" && (
                <>
                  <h2>Active order delays</h2>
                  {Object.entries(delays).map(([reason, count]) => (
                    <div className="row" key={reason}>
                      {reason}
                      <meter value={count} max={active.length || 1} />
                      {count}
                    </div>
                  ))}
                  <h2>Rider utilization</h2>
                  <p>
                    {fleet.filter((r) => r.online && r.activeCount > 0).length}{" "}
                    occupied of {fleet.filter((r) => r.online).length} online
                  </p>
                </>
              )}
              <h2>Paid orders</h2>
              <p>
                {recent.filter((o) => o.payment_status === "SUCCEEDED").length}{" "}
                of {recent.length}
              </p>
              <h2>Preparation time</h2>
              <p>
                {prepared.length
                  ? (
                      prepared.reduce(
                        (n, o) =>
                          n +
                          Date.parse(o.ready_at) -
                          Date.parse(o.accepted_at),
                        0,
                      ) /
                      prepared.length /
                      60000
                    ).toFixed(1) + " min average"
                  : "No completed preparation yet"}
              </p>
              {[
                "PLACED",
                "ACCEPTED",
                "READY",
                "PICKED_UP",
                "DELIVERED",
                "CANCELLED",
              ].map((s) => (
                <div className="row" key={s}>
                  {s}
                  <meter
                    value={recent.filter((o) => o.status === s).length}
                    max={recent.length || 1}
                  />
                  {recent.filter((o) => o.status === s).length}
                </div>
              ))}
            </section>
          ) : role === "rider" ? (
            <>
              <section>
                <h2>Location sharing</h2>
                <label>
                  Location source
                  <select
                    disabled={online}
                    value={gps ? "gps" : "demo"}
                    onChange={(e) => {
                      useGps(e.target.value === "gps");
                      setPosition(null);
                    }}
                  >
                    <option value="demo">Demo · Connaught Place</option>
                    <option value="gps">
                      Device GPS · shares with assigned orders
                    </option>
                  </select>
                </label>
                {online && position && (
                  <p>{position.map((v) => v.toFixed(5)).join(", ")}</p>
                )}
                <p>
                  {online
                    ? "Sending location every five seconds. Keep this tab open."
                    : "Start sharing to receive nearby offers. Leaving this page stops pings. Presence expires after 60 seconds."}
                </p>
                <button
                  disabled={busy}
                  onClick={() => {
                    if (online) act(rider + "/offline");
                    toggle(!online);
                  }}
                >
                  {online ? "Go offline" : "Go online"}
                </button>
                {tab !== "deliveries" && (
                  <>
                    <h2>Offers</h2>
                    {!offers.length && "No pending offers"}
                    {offers.map((o) => (
                      <div className="row" key={o.offer_id}>
                        {short(o.order_id)} ·{" "}
                        {Math.max(
                          0,
                          Math.ceil(
                            (Date.parse(o.expires_at) - Date.now()) / 1000,
                          ),
                        )}{" "}
                        s
                        <button
                          disabled={busy}
                          onClick={() =>
                            act(rider + "/offers/" + o.offer_id + "/accept")
                          }
                        >
                          Accept offer
                        </button>
                      </div>
                    ))}
                  </>
                )}
              </section>
              {tab !== "offers" && (
                <>
                  {trips.length > 0 && <CityMap points={trips} />}
                  {feed}
                </>
              )}
            </>
          ) : tab === "live-map" ? (
            <>
              <p>
                Demand heat · darker areas have more active drop-offs. Green
                dots show online riders.
              </p>
              <CityMap
                heat
                points={[
                  ...trips,
                  ...fleet.flatMap<[number, number, string]>((r) =>
                    r.online && r.lat != null && r.lng != null
                      ? [[r.lat, r.lng, "Rider " + short(r.id)]]
                      : [],
                  ),
                ]}
              />
            </>
          ) : tab === "riders" ? (
            <section>
              <h2>
                {fleet.filter((r) => r.online).length} online · {fleet.length}{" "}
                riders
              </h2>
              {fleet.map((r) => (
                <div className="row" key={r.id}>
                  {short(r.id)}
                  <b>{r.online ? "Online" : "Offline"}</b>
                  {r.activeCount}/{r.capacity} slots
                </div>
              ))}
            </section>
          ) : tab === "simulator" ? (
            <section>
              <h2>Run from the project directory</h2>
              <code>
                npm run simulate -- --riders=10 --restaurants=2 --customers=10
                --orders=20
              </code>
              <p>
                The CLI runs through delivery. Latest evaluation orders appear
                below.
              </p>
              {recent
                .filter((o) => o.restaurant.name.startsWith("Eval Kitchen"))
                .map((o) => (
                  <div className="row" key={o.id}>
                    {short(o.id)} {o.status} {o.rider_id && "Assigned"}
                  </div>
                ))}
            </section>
          ) : (
            feed
          )}
        </>
      )}
    </main>
  );
}
