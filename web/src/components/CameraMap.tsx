import { useEffect, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import type { PublicCamera } from "../api/client";

const DEFAULT_CENTER: [number, number] = [54.71955, 20.5082];

export function CameraMap({
  cameras,
  onSelect,
}: {
  cameras: PublicCamera[];
  onSelect: (id: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!ref.current) return;
    const mapped = cameras.filter((c) => c.on_map && c.lat != null && c.lng != null);
    const map = L.map(ref.current).setView(
      mapped[0] ? [mapped[0].lat!, mapped[0].lng!] : DEFAULT_CENTER,
      17,
    );
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "&copy; OpenStreetMap",
    }).addTo(map);
    for (const cam of mapped) {
      const marker = L.circleMarker([cam.lat!, cam.lng!], {
        radius: 8,
        color: "#ff6b35",
        fillColor: "#ff6b35",
        fillOpacity: 0.8,
      }).addTo(map);
      marker.bindTooltip(cam.name);
      marker.on("click", () => onSelect(cam.id));
    }
    if (mapped.length > 1) {
      map.fitBounds(mapped.map((c) => [c.lat!, c.lng!] as [number, number]), { padding: [24, 24] });
    }
    return () => {
      map.remove();
    };
  }, [cameras, onSelect]);

  return <div ref={ref} className="mapBox" id="object-map" />;
}
