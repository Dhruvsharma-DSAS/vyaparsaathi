import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { ANCHOR_TAGS, BUSINESS_GROUPS, categoryLabel } from "@/lib/map/groups";
import { seedCities } from "@/lib/map/seed-data";

export const runtime = "nodejs";

const RADIUS_KM = 1;
const KM_PER_DEG_LAT = 111.32;

/** Area name from OpenStreetMap Nominatim (cached per ~100 m; short timeout, optional). */
const areaCache = new Map<string, string | null>();
async function areaName(lat: number, lng: number) {
  const key = `${lat.toFixed(3)},${lng.toFixed(3)}`;
  if (areaCache.has(key)) return areaCache.get(key) ?? null;
  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=16&lat=${lat}&lon=${lng}`;
    const response = await fetch(url, {
      headers: { "User-Agent": "VyaparSaathi-City/1.0 (area name lookup)", "Accept-Language": "en" },
      signal: AbortSignal.timeout(4000),
    });
    const data = (await response.json()) as { address?: Record<string, string> };
    const a = data.address ?? {};
    const name = [a.neighbourhood ?? a.suburb ?? a.quarter ?? a.residential, a.city ?? a.town ?? a.state_district].filter(Boolean).join(", ") || null;
    areaCache.set(key, name);
    return name;
  } catch {
    return null;
  }
}

const distanceKm = (aLat: number, aLng: number, bLat: number, bLng: number) => {
  const dLat = (aLat - bLat) * KM_PER_DEG_LAT;
  const dLng = (aLng - bLng) * KM_PER_DEG_LAT * Math.cos((aLat * Math.PI) / 180);
  return Math.sqrt(dLat * dLat + dLng * dLng);
};

/**
 * GET /api/nearby?lat=12.97&lng=77.64
 * What is around a point, from the places database: businesses by group within 1 km, anchors,
 * nearest station and landmark, plus a one-paragraph `context` the AI advisor can use.
 */
export async function GET(request: NextRequest) {
  const lat = Number(request.nextUrl.searchParams.get("lat"));
  const lng = Number(request.nextUrl.searchParams.get("lng"));
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    return NextResponse.json({ error: "lat and lng are required" }, { status: 400 });
  }
  const city = [...seedCities].sort((a, b) => distanceKm(lat, lng, ...a.center) - distanceKm(lat, lng, ...b.center))[0];
  const cityDistance = distanceKm(lat, lng, ...city.center);
  const dLat = RADIUS_KM / KM_PER_DEG_LAT;
  const dLng = RADIUS_KM / (KM_PER_DEG_LAT * Math.cos((lat * Math.PI) / 180));

  const [inBox, stations, name] = await Promise.all([
    prisma.place.findMany({
      where: { lat: { gte: lat - dLat, lte: lat + dLat }, lng: { gte: lng - dLng, lte: lng + dLng } },
      select: { name: true, category: true, lat: true, lng: true },
      take: 5000,
    }),
    prisma.place.findMany({
      where: { category: { in: ["metro_station", "railway_station"] }, lat: { gte: lat - 0.05, lte: lat + 0.05 }, lng: { gte: lng - 0.05, lte: lng + 0.05 } },
      select: { name: true, category: true, lat: true, lng: true },
      take: 200,
    }),
    areaName(lat, lng),
  ]);
  const nearby = inBox.filter((place) => distanceKm(lat, lng, place.lat, place.lng) <= RADIUS_KM);
  const count = (tags: string[]) => nearby.filter((place) => tags.includes(place.category)).length;
  const groups = BUSINESS_GROUPS.map((group) => ({ id: group.id, label: group.label, count: count(group.tags) })).filter((group) => group.count > 0).sort((a, b) => b.count - a.count);
  const fewest = BUSINESS_GROUPS.map((group) => ({ label: group.label, count: count(group.tags) })).sort((a, b) => a.count - b.count).slice(0, 3);
  const anchors = count(ANCHOR_TAGS);
  const station = stations
    .map((place) => ({ name: place.name ?? categoryLabel(place.category), kind: place.category, km: distanceKm(lat, lng, place.lat, place.lng) }))
    .sort((a, b) => a.km - b.km)[0] ?? null;
  const landmark = nearby.filter((place) => place.name && ANCHOR_TAGS.includes(place.category))
    .sort((a, b) => distanceKm(lat, lng, a.lat, a.lng) - distanceKm(lat, lng, b.lat, b.lng))[0]?.name ?? null;
  const covered = cityDistance < 40;

  const context = covered
    ? [
      `${name ?? "User's area"} (${city.name}).`,
      `Within 1 km: ${nearby.length} mapped places; ${groups.slice(0, 6).map((group) => `${group.label} ${group.count}`).join(", ") || "few mapped businesses"}.`,
      `Fewest: ${fewest.map((group) => `${group.label} ${group.count}`).join(", ")}.`,
      `${anchors} footfall anchors (schools, hospitals, offices, banks, stations).`,
      station ? `Nearest ${station.kind === "metro_station" ? "metro" : "rail"} station: ${station.name}, ${station.km.toFixed(1)} km.` : "",
      landmark ? `Landmark: ${landmark}.` : "",
      "Source: OpenStreetMap snapshot; counts are mapped places, not sales or footfall.",
    ].filter(Boolean).join(" ")
    : `${name ?? "User's location"} is outside the cities with map data (${seedCities.map((item) => item.name).join(", ")}). Nearest: ${city.name}, ${Math.round(cityDistance)} km.`;

  return NextResponse.json(
    { lat, lng, area: name, city: city.name, covered, total: nearby.length, groups, fewest, anchors, station, landmark, context },
    { headers: { "Cache-Control": "private, max-age=300" } },
  );
}
