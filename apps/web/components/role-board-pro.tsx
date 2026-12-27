"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
type Order = { id: string; status: string; total: number };
export default function RoleBoardPro({
  role,
  title,
  subtitle,
}: {
  role: string;
  title: string;
  subtitle: string;
}) {
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  async function refresh() {
    setLoading(true);
    const t = localStorage.getItem("tomato_token");
    if (!t) {
      setError("Sign in to load live operational data.");
      setLoading(false);
      return;
    }
    try {
      const r = await fetch(
        `${process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001"}/api/orders`,
        { headers: { Authorization: `Bearer ${t}` } },
      );
      if (!r.ok) throw new Error();
      setOrders((await r.json()).orders ?? []);
      setError("");
    } catch {
      setError("The API could not be reached. Check that Docker is running.");
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    void refresh();
  }, []);
  const active = orders.filter(
    (o) => !["DELIVERED", "CANCELLED"].includes(o.status),
  ).length;
  return (
    <main className="portal">
      <header>
        <Link className="brand" href="/">
          <i /> Tomato Live
        </Link>
        <nav className="topnav">
          <Link href="/dashboard">Overview</Link>
          <Link href="/admin">Live map</Link>
          <span className="status">
            <i /> {role} workspace
          </span>
        </nav>
      </header>
      <section className="board-head">
        <p className="eyebrow">{role} OPERATIONS · LIVE</p>
        <h1>{title}</h1>
        <p>{subtitle}</p>
        <div className="board-actions">
          <button onClick={refresh}>Refresh data</button>
          <Link className="secondary" href="/customer">
            Switch role
          </Link>
        </div>
      </section>
      <div className="kpis">
        <div>
          <small>Orders visible</small>
          <b>{loading ? "—" : orders.length}</b>
          <span>last sync</span>
        </div>
        <div>
          <small>Active dispatch</small>
          <b>{loading ? "—" : active}</b>
          <span>in motion now</span>
        </div>
        <div>
          <small>System status</small>
          <b className="green">Online</b>
          <span>API + worker</span>
        </div>
      </div>
      <section className="card wide">
        <div className="section-title">
          <div>
            <p className="eyebrow">EVENT STREAM</p>
            <h2>Operational feed</h2>
          </div>
          <span className="live-dot">● Live</span>
        </div>
        {error ? (
          <p className="notice">{error}</p>
        ) : loading ? (
          <div className="skeletons">
            <div />
            <div />
            <div />
          </div>
        ) : orders.length === 0 ? (
          <p className="empty">
            No live events yet. Run the simulator or place an order to see
            activity.
          </p>
        ) : (
          orders.slice(0, 20).map((o) => (
            <div className="order" key={o.id}>
              <span className="order-id">#{o.id.slice(0, 8)}</span>
              <b>{o.status.replaceAll("_", " ")}</b>
              <strong>₹{o.total}</strong>
            </div>
          ))
        )}
      </section>
    </main>
  );
}
