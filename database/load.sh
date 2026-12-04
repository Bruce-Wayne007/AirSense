#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# AirSense - one-command load of schema + seed + data into a fresh Postgres
# (Neon or local). Idempotent: safe to re-run, existing rows are skipped.
#
#   DATABASE_URL_DIRECT="postgresql://...neon.tech/neondb?sslmode=require" \
#     bash database/load.sh
#
# Steps
#   1. apply migrations/*.sql in order (schema, indexes, views)
#   2. seed advice profiles (ON CONFLICT DO NOTHING)
#   3. restore the data-only dump (cities, areas, stations, readings,
#      weather, calendar, area features, forecasts, explanations, models)
#   4. reset the sequences so future inserts do not collide
# ---------------------------------------------------------------------------
set -euo pipefail

DB="${DATABASE_URL_DIRECT:-${DATABASE_URL:-}}"
if [[ -z "$DB" ]]; then
  echo "error: set DATABASE_URL_DIRECT (direct, non-pooled Neon connection string)" >&2
  exit 1
fi

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DUMP="$ROOT/database/dumps/airsense_data.sql.gz"

echo "== 1/4 migrations"
for f in "$ROOT"/database/migrations/*.sql; do
  echo "   $(basename "$f")"
  psql "$DB" -v ON_ERROR_STOP=1 -q -f "$f"
done

echo "== 2/4 seed"
psql "$DB" -v ON_ERROR_STOP=1 -q -f "$ROOT/database/seeds/advice_profiles.sql"

echo "== 3/4 data dump (21 MB compressed, ~1.5 M rows)"
if [[ -f "$DUMP" ]]; then
  gunzip -c "$DUMP" | psql "$DB" -v ON_ERROR_STOP=1 -q
else
  echo "   ! $DUMP missing - schema only" >&2
fi

echo "== 4/4 sequences"
psql "$DB" -v ON_ERROR_STOP=1 -q <<'SQL'
SELECT setval(pg_get_serial_sequence('areas', 'area_id'),
              coalesce((SELECT max(area_id) FROM areas), 1));
SELECT setval(pg_get_serial_sequence('air_readings', 'reading_id'),
              coalesce((SELECT max(reading_id) FROM air_readings), 1));
SELECT setval(pg_get_serial_sequence('weather', 'id'),
              coalesce((SELECT max(id) FROM weather), 1));
SELECT setval(pg_get_serial_sequence('forecasts', 'forecast_id'),
              coalesce((SELECT max(forecast_id) FROM forecasts), 1));
SELECT setval(pg_get_serial_sequence('job_runs', 'run_id'),
              coalesce((SELECT max(run_id) FROM job_runs), 1));
SQL

psql "$DB" -q -c "ANALYZE;"
psql "$DB" -c "SELECT (SELECT count(*) FROM cities) AS cities,
                      (SELECT count(*) FROM areas) AS areas,
                      (SELECT count(*) FROM air_readings) AS readings,
                      (SELECT count(*) FROM forecasts) AS forecasts;"
echo "done."
