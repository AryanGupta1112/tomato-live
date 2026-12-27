"use client";
import { useEffect, useState } from "react";
export default function RoleBoard({
  role,
  title,
  subtitle,
}: {
  role: string;
  title: string;
  subtitle: string;
}) {
  const [orders, setOrders] = useState<any[]>([]);
  useEffect(() => {
    const t = localStorage.getItem("tomato_token");
    if (t)
      fetch(
        `${process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001"}/api/orders`,
        { headers: { Authorization: `Bearer ${t}` } },
      )
        .then((r) => (r.ok ? r.json() : null))
        .then((x) => setOrders(x?.orders ?? []));
  }, []);
  return (
    <main className="portal">
      <header>
        <span className="brand">
          <i /> Tomato Live
        </span>
        <span className="status">{role} workspace</span>
      </header>
      <section className="board-head">
        <p className="eyebrow">{role} OPERATIONS</p>
        <h1>{title}</h1>
        <p>{subtitle}</p>
      </section>
      <div className="kpis">
        <div>
          <small>Orders visible</small>
          <b>{orders.length}</b>
        </div>
        <div>
          <small>Active dispatch</small>
          <b>
            {
              orders.filter(
                (o) => !["DELIVERED", "CANCELLED"].includes(o.status),
              ).length
            }
          </b>
        </div>
        <div>
          <small>System</small>
          <b className="green">Online</b>
        </div>
      </div>
      <section className="card wide">
        <h2>Operational feed</h2>
        {orders.length === 0 ? (
          <p>No live events yet.</p>
        ) : (
          orders.map((o) => (
            <div className="order" key={o.id}>
              <span>{o.id.slice(0, 8)}</span>
              <b>{o.status}</b>
              <strong>₹{o.total}</strong>
            </div>
          ))
        )}
      </section>
    </main>
  );
}
