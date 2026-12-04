# AirSense working notes (internal)

## Verified platform facts (checked 2026-12-04)
- Vercel Functions: max duration Hobby 300 s (default and max), Pro 800 s; memory Hobby 2 GB / 1 vCPU;
  uncompressed bundle limit 250 MB (500 MB Python); request body 4.5 MB; response body 4.5 MB.
  Source: https://vercel.com/docs/functions/limitations (last_updated 2026-08-24)
- Vercel Cron: 100 cron jobs per project on all plans; Hobby minimum interval **once per day**,
  scheduling precision ±59 min; per-minute needs Pro. Source: https://vercel.com/docs/cron-jobs/usage-and-pricing
- Neon free tier: ~0.5 GB storage, scale-to-zero compute (check live at build time).

## Data sources actually used
- Open-Meteo Air Quality API (CAMS reanalysis/forecast), start_date/end_date supported, no key.
  Vars: pm2_5, pm10, nitrogen_dioxide, sulphur_dioxide, carbon_monoxide, ozone. CO in µg/m³ → /1000 for CPCB mg/m³.
- Open-Meteo archive + forecast API: temperature_2m, relative_humidity_2m, wind_speed_10m,
  wind_direction_10m, precipitation, surface_pressure, cloud_cover. NO boundary_layer_height (returns null) → documented gap.
- OSM: public Overpass mirrors were broken (osm3s DB missing / 502). Main OSM API
  api.openstreetmap.org/api/0.6/map?bbox=... works (50k node limit → adaptive tiling in ml/enrich_landuse.py).
- WorldPop 2020 India 1 km aggregated GeoTIFF (19 MB) works.
- NASA FIRMS needs MAP_KEY (not available) → optional module, features default 0.

## Project decisions
- Next.js 15 + React 19 + Tailwind 3, postgres.js, react-leaflet 5, India states GeoJSON (37 states, 226 KB).
- Local Postgres 16 in sandbox for dev: postgresql://postgres:postgres@localhost:5432/airsense
- 8 cities × 9 neighbourhoods = 72 areas, 630,720 hourly air readings + weather rows.
- Horizons knots: 1, 6, 12, 24, 36, 48 h; intermediate hours interpolated in log-horizon space.
- Conformal 80% intervals from validation residuals, per city + global fallback.
- Exported LightGBM JSON trees + TS interpreter for the cron refresh (app/src/lib/model.ts).
- Cron: daily at 01:00 UTC (Hobby limit), CRON_SECRET bearer auth.

## Running processes / paths
- /home/ubuntu/airsense/{config,data,database,ml,app,tests,docs}
- Logs: data/processed/{enrich,ingest_pilot,ingest_rest,train_full}.log

## Deployment session (4 Dec, late)
- GitHub connector token: Bruce-Wayne007, permissionless (cannot create repos). Must ask user to create empty repo, then `git remote add origin https://github.com/Bruce-Wayne007/airsense.git && git push -u origin main`.
- Git commit already made locally (0403651), 107 files, .gitignore excludes node_modules/.next/data raw/models txt.
- Vercel MCP available: create_git_project, create_project, create_project_env, create_deployment, list_teams, get_auth_user.
- Neon connector NOT enabled by user (declined); Neon storage may need Vercel Marketplace dashboard or Neon direct signup.
- Vercel team: rakshh (team_hNYZkb7BHQptfUuMZE3vWzP6), project airsense = prj_P2P72eSESzp1bfMCyccoSNWnOrka, linked to Bruce-Wayne007/AirSense, root app, prod main.
- CRON_SECRET=b52dac6b0ba5ffdddf87c88d2912a55634757d5a6a81aa24
- REPORT_SALT=675b016f3ba8ba17a0ff76cb222fb9ea184864b8d896fc09
- GitHub connector token is read-only (403 on push); need user PAT.
- LIVE: https://airsense-five-sigma.vercel.app ; Neon store neon-emerald-compass (sin1); cron registered; refresh ok (72 areas, 3456 rows, 44.4s).
- GitHub repo Bruce-Wayne007/AirSense still EMPTY: connector token read-only; user must push from own machine.
