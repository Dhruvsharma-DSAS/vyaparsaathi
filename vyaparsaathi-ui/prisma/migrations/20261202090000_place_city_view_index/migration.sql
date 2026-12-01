-- Speeds up "places in the visible part of one city map" (GET /api/places).
CREATE INDEX IF NOT EXISTS "Place_city_lat_lng_idx" ON "Place"("city", "lat", "lng");
