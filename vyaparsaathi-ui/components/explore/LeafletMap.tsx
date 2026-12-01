"use client";

import "leaflet/dist/leaflet.css";
import L from "leaflet";
import { useEffect, useRef, useState } from "react";
import type { MapLayerId } from "@/lib/config";
import { gapColours } from "@/lib/map/gap";
import { categoryLabel, colourFor, emojiFor } from "@/lib/map/groups";
import type { MapPayload, MapPlace } from "@/lib/map/types";

type Props = {
  data: MapPayload;
  layers: Record<MapLayerId, boolean>;
  places: MapPlace[];
  selected: string | null;
  onSelect: (area: string) => void;
  labels: { sample: string; noSample: string; supply: string };
  /** Called with "south,west,north,east" whenever the visible area settles. */
  onViewChange?: (bbox: string) => void;
  /** Fly to this point (e.g. an opportunity area picked from the list). */
  focus?: { lat: number; lng: number; key: string } | null;
  /** "You are here" marker for the user's shared location. */
  you?: { lat: number; lng: number; label: string } | null;
};

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
const hour = (h: number) => `${String(h).padStart(2, "0")}:00`;
const drawOrder: MapLayerId[] = ["wards", "density", "places", "stations", "areas"];
/** Zoomed in this far (and with few enough places), places show as emoji pins instead of dots. */
const PIN_ZOOM = 15;
const PIN_LIMIT = 400;

function pinIcon(emoji: string, colour: string, extra = "") {
  return L.divIcon({
    className: "",
    html: `<span class="vs-pin ${extra}" style="--c:${colour}"><span>${emoji}</span></span>`,
    iconSize: extra.includes("big") ? [40, 40] : [30, 30],
    iconAnchor: extra.includes("big") ? [20, 40] : [15, 30],
    popupAnchor: [0, extra.includes("big") ? -36 : -28],
  });
}

/** A place card for the popup: a bright illustrated banner, the details, and links to see real photos. */
function placeCard(options: { title: string; category: string; colour: string; emoji: string; lines: string[]; photos: string; osm?: string; directions: string }) {
  const { title, category, colour, emoji, lines, photos, osm, directions } = options;
  return `<div style="--c:${colour}">
    <div class="vs-card-banner">
      <span class="mini" style="left:14px;top:12px">${emoji}</span>
      <span class="mini" style="right:16px;bottom:10px;animation-delay:1s">✨</span>
      <span class="big-emoji">${emoji}</span>
    </div>
    <div class="vs-card-body">
      <h4>${escapeHtml(title)}</h4>
      <span class="vs-card-chip">${escapeHtml(category)}</span>
      ${lines.filter(Boolean).map((line) => `<p>${line}</p>`).join("")}
      <div class="vs-card-actions">
        <a href="${escapeHtml(photos)}" target="_blank" rel="noopener noreferrer">📷 Photos</a>
        <a href="${escapeHtml(directions)}" target="_blank" rel="noopener noreferrer">🧭 Go</a>
        ${osm ? `<a href="${escapeHtml(osm)}" target="_blank" rel="noopener noreferrer">🗺️ OSM</a>` : ""}
      </div>
    </div>
  </div>`;
}

const googleSearch = (query: string) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
const googleDirections = (lat: number, lng: number) => `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;

/** Plain Leaflet on OpenStreetMap tiles. Each layer is redrawn from the Prisma-backed payload. */
export default function LeafletMap({ data, layers, places, selected, onSelect, labels, onViewChange, focus, you }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const groupsRef = useRef<Record<MapLayerId, L.LayerGroup> | null>(null);
  const markersRef = useRef<Map<string, { marker: L.Marker; colour: string; big: boolean }>>(new Map());
  const [zoom, setZoom] = useState(12);
  const fittedCity = useRef<string | null>(null);
  const viewChange = useRef(onViewChange);
  useEffect(() => { viewChange.current = onViewChange; }, [onViewChange]);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const map = L.map(containerRef.current, { scrollWheelZoom: false, preferCanvas: true });
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: "&copy; OpenStreetMap contributors",
    }).addTo(map);
    mapRef.current = map;
    let timer: number | undefined;
    const report = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (mapRef.current !== map) return; // map was removed meanwhile
        const b = map.getBounds();
        viewChange.current?.([b.getSouth(), b.getWest(), b.getNorth(), b.getEast()].map((n) => n.toFixed(4)).join(","));
      }, 250);
    };
    map.on("moveend", report);
    map.on("zoomend", () => setZoom(map.getZoom()));
    groupsRef.current = { wards: L.layerGroup(), density: L.layerGroup(), places: L.layerGroup(), stations: L.layerGroup(), areas: L.layerGroup() };
    return () => {
      window.clearTimeout(timer);
      map.off("moveend", report);
      map.remove();
      mapRef.current = null;
      groupsRef.current = null;
      fittedCity.current = null; // a new map instance needs its view set again
    };
  }, []);

  // Rebuild layer contents when the city data changes.
  useEffect(() => {
    const map = mapRef.current;
    const groups = groupsRef.current;
    if (!map || !groups) return;
    Object.values(groups).forEach((group) => group.clearLayers());
    markersRef.current.clear();

    data.wards.forEach((ward) => {
      if (!ward.geometry) return;
      L.geoJSON(ward.geometry as GeoJSON.GeoJsonObject, {
        style: {
          color: "#15803d", weight: 1,
          fillColor: ward.topGap ? "#4ade80" : "#94a3b8",
          fillOpacity: ward.topGap ? Math.min(0.08 + ward.topGap.gap * 0.35, 0.4) : 0.05,
        },
      })
        .bindTooltip(`${escapeHtml(ward.name)} · ${ward.population.toLocaleString("en-IN")}${ward.topGap ? ` · gap: ${escapeHtml(ward.topGap.category)}` : ""}`, { sticky: true })
        .addTo(groups.wards);
    });

    const maxCount = Math.max(1, ...data.density.map((cell) => cell.count));
    data.density.forEach((cell) => {
      const share = cell.count / maxCount;
      L.circleMarker([cell.lat, cell.lng], { radius: 3 + share * 11, stroke: false, fillColor: "#15803d", fillOpacity: 0.12 + share * 0.45 })
        .bindTooltip(`${cell.count} places${cell.landmark ? ` · near ${escapeHtml(cell.landmark)}` : ""}`)
        .addTo(groups.density);
    });

    data.stations.forEach((station) => {
      L.marker([station.lat, station.lng], { icon: pinIcon("🚉", "#0f5e57") })
        .bindTooltip(`${escapeHtml(station.name)} · peak ${hour(station.peakHour)} (${station.peakValue}/100)`, { direction: "top" })
        .addTo(groups.stations);
    });

    data.areas.forEach((area) => {
      const sample = area.samples[0];
      const colour = gapColours[sample?.label ?? "none"];
      const marker = L.marker([area.lat, area.lng], { icon: pinIcon("🏪", colour, sample ? "big" : ""), zIndexOffset: 500 })
        .bindTooltip(area.name, { direction: "top", offset: [0, -34] })
        .bindPopup(placeCard({
          title: area.name, category: sample ? `${labels.sample}: ${sample.label}` : labels.noSample, colour, emoji: "🏪",
          lines: [], photos: googleSearch(`${area.name}, ${data.city}`), directions: googleDirections(area.lat, area.lng),
        }), { className: "vs-popup", maxWidth: 240 })
        .on("click", () => onSelect(area.name))
        .addTo(groups.areas);
      markersRef.current.set(area.name, { marker, colour, big: Boolean(sample) });
    });
    data.supplyMarkets.forEach((market) => {
      L.marker([market.lat, market.lng], { icon: pinIcon("🧺", "#16a34a") })
        .bindTooltip(`${labels.supply}: ${escapeHtml(market.name)}`, { direction: "top" })
        .addTo(groups.areas);
    });

    if (fittedCity.current !== data.city) {
      fittedCity.current = data.city;
      const points = [...data.areas, ...data.supplyMarkets].map((point) => L.latLng(point.lat, point.lng));
      if (points.length > 1) map.fitBounds(L.latLngBounds(points), { padding: [36, 36] });
      else map.setView(data.center, data.zoom);
      map.fire("moveend");
    }
  }, [data, labels, onSelect]);

  const usePins = zoom >= PIN_ZOOM && places.length <= PIN_LIMIT;
  useEffect(() => {
    const group = groupsRef.current?.places;
    if (!group) return;
    group.clearLayers();
    places.forEach((place) => {
      const colour = colourFor(place.category);
      const emoji = emojiFor(place.category);
      const title = place.name || categoryLabel(place.category);
      const card = placeCard({
        title, category: categoryLabel(place.category), colour, emoji,
        lines: [
          place.cuisine ? `🍴 ${escapeHtml(place.cuisine.replaceAll(";", ", "))}` : "",
          place.openingHours ? `🕒 ${escapeHtml(place.openingHours)}` : "",
        ],
        photos: googleSearch(place.name ? `${place.name}, ${data.city}` : `${place.lat},${place.lng}`),
        directions: googleDirections(place.lat, place.lng),
        osm: place.sourceUrl?.startsWith("https://www.openstreetmap.org/") ? place.sourceUrl : undefined,
      });
      const marker = usePins
        ? L.marker([place.lat, place.lng], { icon: pinIcon(emoji, colour) })
        : L.circleMarker([place.lat, place.lng], { radius: 5, color: "#fff", weight: 1.5, fillColor: colour, fillOpacity: 0.95 });
      marker
        .bindTooltip(`${emoji} ${escapeHtml(title)}`)
        .bindPopup(card, { className: "vs-popup", maxWidth: 240 })
        .addTo(group);
    });
  }, [places, usePins, data.city]);

  // Show or hide each group; re-adding in draw order keeps pins above polygons.
  useEffect(() => {
    const map = mapRef.current;
    const groups = groupsRef.current;
    if (!map || !groups) return;
    drawOrder.forEach((id) => {
      groups[id].remove();
      if (layers[id]) groups[id].addTo(map);
    });
  }, [layers, data, places]);

  useEffect(() => {
    if (focus && mapRef.current) mapRef.current.flyTo([focus.lat, focus.lng], 15, { duration: 0.8 });
  }, [focus]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !you) return;
    const marker = L.marker([you.lat, you.lng], {
      icon: L.divIcon({ className: "", html: '<span class="you-pin"></span>', iconSize: [22, 22], iconAnchor: [11, 11] }),
      zIndexOffset: 1000,
    }).bindTooltip(escapeHtml(you.label), { permanent: true, direction: "top", offset: [0, -12] }).addTo(map);
    return () => { marker.remove(); };
  }, [you, data]);

  useEffect(() => {
    markersRef.current.forEach(({ marker, colour, big }, name) => marker.setIcon(pinIcon("🏪", colour, `${big ? "big" : ""} ${name === selected ? "selected" : ""}`)));
    if (selected) markersRef.current.get(selected)?.marker.openPopup();
  }, [selected, data]);

  return <div ref={containerRef} className="h-[420px] w-full overflow-hidden rounded-2xl" aria-label="Area map" role="region" />;
}
