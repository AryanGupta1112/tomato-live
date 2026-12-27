export function haversineMeters(aLat: number, aLng: number, bLat: number, bLng: number) {
  const R = 6_371_000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const s1 = Math.sin(dLat / 2);
  const s2 = Math.sin(dLng / 2);
  const h = s1 * s1 + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * s2 * s2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export type EtaEstimate = {
  minutes: number;
  distance_m: number;
  method: "haversine_adjusted" | "road_routing";
  note: string;
};

export function etaFromMeters(distanceMeters: number, speedKmh: number, roadFactor: number): EtaEstimate {
  const adjustedKm = (distanceMeters / 1000) * roadFactor;
  const minutes = Math.max(1, Math.round((adjustedKm / Math.max(speedKmh, 1)) * 60));
  return {
    minutes,
    distance_m: Math.round(distanceMeters),
    method: "haversine_adjusted",
    note: "Estimate uses straight-line distance adjusted by a road factor and an average city speed. It is not a turn-by-turn navigation ETA.",
  };
}

export function jitter(lat: number, lng: number, radiusKm: number, index: number, total: number) {
  const angle = (2 * Math.PI * index) / Math.max(total, 1);
  const dist = radiusKm * (0.35 + (index % 5) * 0.12);
  const dLat = (dist / 111) * Math.cos(angle);
  const dLng = (dist / (111 * Math.cos((lat * Math.PI) / 180))) * Math.sin(angle);
  return { lat: lat + dLat, lng: lng + dLng };
}
