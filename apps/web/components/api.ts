export const base =
  (process.env.NEXT_PUBLIC_API_URL || "http://localhost:3001") + "/api/";
export async function api(path: string, body?: object, key?: string) {
  const token = sessionStorage.getItem("token");
  const res = await fetch(base + path, {
    method: body ? "POST" : "GET",
    headers: {
      ...(token ? { Authorization: "Bearer " + token } : {}),
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(key ? { "Idempotency-Key": key } : {}),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(path==="support/ask"?25000:12000),
  });
  const data = await res.json();
  if (res.status === 401 && token) {
    sessionStorage.removeItem("token");
    location.reload();
  }
  if (!res.ok || data.body?.error)
    throw Error(
      data.error?.message || data.body?.error?.message || "Request failed",
    );
  return data;
}
export type Order = {
  id: string;
  status: string;
  total: number;
  payment_status: string;
  rider_id: string | null;
  delivery_lat: number;
  delivery_lng: number;
  delivery_address: string;
  restaurant: { lat: number; lng: number; name: string };
  items: { name: string; quantity: number }[];
  history: { at: string; to: string }[];
  ready_at: string;
  accepted_at: string;
};
export const short = (id: string) => "#" + id.slice(0, 8);
export const done = (o: Order) => ["DELIVERED", "CANCELLED"].includes(o.status);
