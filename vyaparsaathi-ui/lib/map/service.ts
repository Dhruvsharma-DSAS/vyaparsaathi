import "server-only";
import type { City } from "../types";
import { marketGap } from "./gap";
import { seedCities } from "./seed-data";
import type { MapArea, MapPayload, MapStation, MapWard } from "./types";

function withGap<T extends { placesFound: number; population: number; cityMedianPlacesPer10000: number }>(sample: T) {
  return { ...sample, ...marketGap(sample.placesFound, sample.population, sample.cityMedianPlacesPer10000) };
}

/** Reads one city's map layer from the Prisma database. */
async function fromDatabase(city: City): Promise<MapPayload | null> {
  const { prisma } = await import("../db");
  const row = await prisma.city.findUnique({
    where: { name: city },
    include: {
      supplyMarkets: { orderBy: { name: "asc" } },
      areas: {
        orderBy: { name: "asc" },
        include: { samples: { include: { supplyMarket: true }, orderBy: { category: "asc" } } },
      },
    },
  });
  if (!row) return null;
  const [wards, density, stations, placeCategories, snapshot] = await Promise.all([
    prisma.ward.findMany({ where: { city }, include: { stats: true }, orderBy: { id: "asc" } }),
    prisma.densityCell.findMany({ where: { city }, select: { lat: true, lng: true, count: true, landmarkName: true, categories: true } }),
    prisma.rushStation.findMany({ where: { city }, orderBy: { name: "asc" } }),
    prisma.place.groupBy({ by: ["category"], where: { city }, _count: { _all: true }, orderBy: { _count: { category: "desc" } } }),
    prisma.place.findFirst({ where: { city }, select: { retrievedAt: true }, orderBy: { retrievedAt: "desc" } }),
  ]);
  return {
    city,
    center: [row.centerLat, row.centerLng],
    zoom: row.defaultZoom,
    source: "database",
    supplyMarkets: row.supplyMarkets.map(({ name, lat, lng }) => ({ name, lat, lng })),
    areas: row.areas.map((area): MapArea => ({
      name: area.name,
      lat: area.lat,
      lng: area.lng,
      approximate: area.approximate,
      samples: area.samples.map((sample) => withGap({
        category: sample.category,
        placesFound: sample.placesFound,
        population: sample.population,
        cityMedianPlacesPer10000: sample.cityMedianPlacesPer10000,
        supplyMarket: sample.supplyMarket?.name ?? null,
        supplyDistanceKm: sample.supplyDistanceKm,
        confidence: sample.confidence,
      })),
    })),
    wards: wards.map((ward): MapWard => {
      const best = ward.stats.filter((stat) => (stat.gap ?? 0) > 0).sort((a, b) => (b.gap ?? 0) - (a.gap ?? 0))[0];
      return {
        id: ward.id, name: ward.name, population: ward.population,
        geometry: (ward.geometry as unknown as GeoJSON.Geometry | null) ?? null,
        topGap: best ? { category: best.category, gap: best.gap ?? 0 } : null,
      };
    }),
    density: density.map((cell) => ({
      lat: cell.lat, lng: cell.lng, count: cell.count, landmark: cell.landmarkName,
      categories: (cell.categories ?? {}) as Record<string, number>,
    })),
    stations: stations.map((station): MapStation => {
      const curve = station.weekday as number[];
      const peakValue = Math.max(...curve);
      return { name: station.name, lat: station.lat, lng: station.lng, kind: station.kind, peakHour: curve.indexOf(peakValue), peakValue };
    }),
    placeCategories: placeCategories.map((item) => ({ category: item.category, count: item._count._all })),
    totalPlaces: placeCategories.reduce((sum, item) => sum + item._count._all, 0),
    snapshotDate: snapshot?.retrievedAt.toISOString() ?? null,
  };
}

/** Same shape built straight from the seed rows, used when no database is available. */
function fromSeed(city: City): MapPayload | null {
  const seed = seedCities.find((item) => item.name === city);
  if (!seed) return null;
  return {
    city,
    center: seed.center,
    zoom: seed.zoom,
    source: "seed-fallback",
    supplyMarkets: seed.supplyMarkets,
    wards: [],
    density: [],
    stations: [],
    placeCategories: [],
    totalPlaces: 0,
    snapshotDate: null,
    areas: seed.areas.map((area) => ({
      ...area,
      approximate: true,
      samples: seed.samples
        .filter((sample) => sample.area === area.name)
        .map((sample) => withGap({ ...sample, area: undefined })),
    })),
  };
}

/** The map data is a fixed snapshot, so each city is built once per server and reused for an hour. */
const CACHE_MS = 60 * 60 * 1000;
const cache = new Map<City, { at: number; payload: Promise<MapPayload | null> }>();

async function load(city: City): Promise<MapPayload | null> {
  try {
    const fromDb = await fromDatabase(city);
    if (fromDb) return fromDb;
  } catch (error) {
    console.warn("Map database unavailable, serving seed data:", (error as Error).message);
  }
  return fromSeed(city);
}

export async function getCityMap(city: City): Promise<MapPayload | null> {
  const hit = cache.get(city);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.payload;
  // Share one in-flight load between requests that arrive together.
  const payload = load(city);
  cache.set(city, { at: Date.now(), payload });
  const result = await payload;
  if (!result || result.source !== "database") cache.delete(city); // retry the database next time
  return result;
}
