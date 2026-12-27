import L from "leaflet";
import { useEffect, useRef } from "react";
export default function CityMap({
  points,
  heat = false,
  route = false,
  picked = false,
}: {
  heat?: boolean;
  route?: boolean;
  picked?: boolean;
  points: [number, number, string][];
}) {
  const host = useRef<HTMLDivElement>(null),
    map = useRef<L.Map | null>(null),
    previous = useRef(new Map<string, L.LatLng>()),
    fitted = useRef(0);
  useEffect(() => {
    const m = L.map(host.current!).setView([28.62, 77.21], 13);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution:
        '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    }).addTo(m);
    map.current = m;
    return () => {
      m.remove();
      fitted.current = 0;
    };
  }, []);
  useEffect(() => {
    const m = map.current!,
      group = L.layerGroup().addTo(m);
    const frames: number[] = [];
    const heatCanvas = document.createElement("canvas");
    const draw = () => {
      const size = m.getSize();
      heatCanvas.width = size.x;
      heatCanvas.height = size.y;
      const ctx = heatCanvas.getContext("2d")!;
      L.DomUtil.setPosition(heatCanvas, m.containerPointToLayerPoint([0, 0]));
      for (const [lat, lng, name] of points) {
        if (!name.startsWith("#")) continue;
        const { x, y } = m.latLngToContainerPoint([lat, lng]);
        const g = ctx.createRadialGradient(x, y, 0, x, y, 58);
        g.addColorStop(0, "rgba(221,33,12,.43)");
        g.addColorStop(0.55, "rgba(255,159,26,.21)");
        g.addColorStop(1, "transparent");
        ctx.fillStyle = g;
        ctx.fillRect(x - 58, y - 58, 116, 116);
      }
    };
    if (heat) {
      heatCanvas.style.pointerEvents = "none";
      heatCanvas.style.position = "absolute";
      m.getPanes().overlayPane.append(heatCanvas);
      draw();
      m.on("moveend resize", draw);
    }
    const locations = points.map(([lat, lng, label]) => {
      const p = L.latLng(lat, lng);
      const tooltip = document.createElement("span");
      tooltip.textContent = label;
      const marker = L.circleMarker(p, {
        radius: 9,
        color: "white",
        fillColor: label.startsWith("Rider") ? "#087965" : "#dc3928",
        fillOpacity: 1,
      })
        .bindTooltip(tooltip)
        .addTo(group);
      if (label.startsWith("Rider")) {
        const start = previous.current.get(label),
          t = performance.now();
        previous.current.set(label, p);
        if (
          start &&
          !start.equals(p) &&
          !matchMedia("(prefers-reduced-motion: reduce)").matches
        ) {
          const step = (now: number) => {
            const k = Math.min(1, (now - t) / 1800);
            marker.setLatLng([
              start.lat + (lat - start.lat) * k,
              start.lng + (lng - start.lng) * k,
            ]);
            if (k < 1) frames.push(requestAnimationFrame(step));
          };
          step(t);
        }
      }
      return p;
    });
    if (route && locations.length >= 2) {
      const [shop, drop, rider] = locations;
      L.polyline(
        rider ? (picked ? [rider, drop] : [rider, shop, drop]) : [shop, drop],
        { color: "#bf3928", dashArray: "8 9", className: "journey", weight: 4 },
      )
        .addTo(group)
        .bringToBack();
    }
    if (locations.length && fitted.current !== locations.length)
      m.fitBounds(L.latLngBounds(locations), {
        padding: [35, 35],
        maxZoom: 15,
      });
    fitted.current = locations.length;
    return () => {
      frames.forEach(cancelAnimationFrame);
      heatCanvas.remove();
      m.off("moveend resize", draw);
      group.remove();
    };
  }, [points, heat, route, picked]);
  return <div ref={host} className="map" aria-label="Delivery locations" />;
}
