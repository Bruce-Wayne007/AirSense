# AirSense — neighbourhood air-quality forecasts for India

AirSense forecasts **CPCB AQI and PM2.5 for the next 48 hours** at the
neighbourhood level in eight Indian cities, shows how confident the model is,
and turns each forecast into plain-English health advice ("avoid the 7–9 am run
tomorrow"). The entire live product — frontend, API and the scheduled refresh
job — runs on **Vercel** with **Neon Postgres** from the Vercel Marketplace.
Everything heavy (data ingestion, training, SHAP) runs offline and ships only
small artefacts: LightGBM trees exported as JSON (~8 MB) and a SQL dump.

> **Honesty note.** Air quality is computed from the **CAMS global model grid**
> (via Open-Meteo), not from CPCB regulatory monitors. Every screen labels the
> values as modelled estimates, and the daily job labels forecasts built from
> old observations as **stale**. Nothing synthetic is ever presented as
> measured.

![AirSense home page](docs/screenshots/home.png)

## 0. Live deployment (4 Dec 2026)

| | |
|---|---|
| **Production URL** | **https://airsense-five-sigma.vercel.app** |
| Vercel project | `rakshh1/airsense` (`prj_P2P72eSESzp1bfMCyccoSNWnOrka`), root directory `app`, framework Next.js |
| Database | Neon via Vercel Marketplace (`neon-emerald-compass`, free plan, region `sin1` — Singapore is the closest Marketplace region to India) |
| Cron | `/api/cron/refresh`, daily `0 1 * * *` UTC — registered and confirmed with `vercel crons ls` |
| First manual refresh | `{"ok":true,"areas":72,"rows":3456,"nowcastRows":3816,"seconds":44.4}` |
| Data loaded | 8 cities · 72 areas · 634,608 readings · 10,320 forecasts · 648 SHAP explanations |

How it was deployed: the source was uploaded from the build sandbox with
`vercel deploy --prod`; Neon was provisioned in-place with
`vercel install neon --billing-plan free_v3 --meta region=sin1` (which injects
`DATABASE_URL`, `DATABASE_URL_UNPOOLED`, `PG*` and `POSTGRES_*`); the data was
loaded with `bash database/load.sh`; the project was redeployed so the injected
`DATABASE_URL` took effect. The repository is linked, so a future `git push` to
`main` rebuilds with identical settings. `.vercelignore` keeps `/data`,
`/database/dumps` and test caches out of the upload while leaving
`app/src/data` (needed at build time) in.

---

## 1. What it does

| Page | Purpose |
|---|---|
| `/` Home | AQI now for your area, next-6-hour strip, cleanest window, neighbourhood list |
| `/india` | Choropleth of state-level AQI + city leaderboard |
| `/forecast` | 48-hour curve with 80 % interval band, +6/+24/+48 h cards, top-3 SHAP drivers |
| `/map` | Leaflet map of neighbourhood bubbles with a 48-hour time slider |
| `/advice` | Personalised do/don't lists for runners, children, elders, asthma, cyclists |
| `/compare` | Two cities or two neighbourhoods side by side |
| `/insights` | Diurnal profile, day-of-week, weekday/weekend, seasonality, error analysis |
| `/report` | Residents report what they see; reports sanity-check forecasts |
| `/about` | Method, data sources, model accuracy, retraining impact, data dictionary |

City selection persists across pages; the header shows
"Forecast updated X hours ago" (or a **stale** badge when observations lag).

## 2. Architecture

```mermaid
flowchart LR
    subgraph Offline["Offline pipeline (this sandbox / any CI machine)"]
        A1[Open-Meteo CAMS<br/>air quality] --> B[ingest.py<br/>config-driven]
        A2[Open-Meteo weather<br/>ERA5/IFS] --> B
        A3[OSM + WorldPop<br/>enrich_landuse.py] --> B
        A4[calendar.yaml<br/>holidays/festivals] --> B
        B --> C[(Postgres)]
        C --> D[features.py<br/>~60 features, 6 horizons]
        D --> E[train.py<br/>LightGBM global + per city<br/>Ridge / RF / persistence]
        E --> F[metrics.json<br/>+ model_registry]
        E --> G[export_model.py<br/>trees to JSON]
        E --> H[predict.py<br/>forecasts + SHAP top-3]
        H --> C
        C --> I[(SQL dump<br/>21 MB gz)]
    end

    subgraph Vercel["Vercel (live product)"]
        J[Cron 01:00 UTC<br/>/api/cron/refresh] -->|nowcast ingest<br/>Open-Meteo| K[(Neon Postgres)]
        J -->|runs JSON trees<br/>in-process| K
        L[Next.js App Router<br/>9 pages + 12 APIs] --> K
        M[Visitor browser] --> L
    end

    G --> L
    I --> K
```

Why this split: Vercel functions cap at **300 s / 250 MB (Hobby)** and cron runs
**once per day** there, so training cannot live on Vercel. The daily job only
does ~80 HTTP fetches, one in-process tree evaluation and a bulk insert —
measured **8–11 s** locally.

### Daily refresh job

1. **Nowcast ingest** — pulls the last 3 days of hourly pollutants for all 72
   neighbourhoods, computes CPCB AQI with the same 24 h/8 h rolling rules as
   the offline pipeline, appends new hours (`source = open-meteo-cams-nowcast`,
   existing rows untouched).
2. **Weather** — one 3-day forecast per city (8 requests, not 72).
3. **Forecast** — TypeScript interpreter for the exported LightGBM trees,
   log-horizon interpolation between the 1/6/12/24/36/48 h knots, conformal
   80 % intervals from `metrics.json`.
4. **Explanations** — offline SHAP reasons are carried forward by horizon.

If the newest observation is older than 3 h, the gap is filled by repeating the
last 24-hour pattern, the issue is anchored to *now*, and every row is written
with `is_stale = true` so the UI can say exactly how old the data is.

## 3. Verified Vercel limits (checked 4 Dec 2026)

| Limit | Hobby | Pro | How AirSense stays inside |
|---|---|---|---|
| Function max duration | 300 s (default **and** max) | 800 s | refresh job takes 8–11 s |
| Uncompressed bundle | 250 MB (500 MB Python) | same | models 8 MB JSON, no Python on Vercel |
| Cron jobs per project | 100 | 100 | one job |
| Minimum cron interval | **once per day** (±59 min) | once per minute | daily job; set `schedule` to `*/15 * * * *` on Pro |
| Request/response body | 4.5 MB | 4.5 MB | JSON APIs return ≤ 60 KB |

Sources: [functions/limitations](https://vercel.com/docs/functions/limitations),
[cron-jobs/usage-and-pricing](https://vercel.com/docs/cron-jobs/usage-and-pricing).

## 4. Repository layout

```
airsense/
├── config/            cities.yaml, calendar.yaml, area_features.yaml
├── data/              raw/, processed/, models/ (local only, not deployed)
├── database/
│   ├── migrations/001_init.sql     schema, indexes, views, monthly rollup
│   ├── seeds/advice_profiles.sql   5 health profiles × 6 categories
│   ├── dumps/airsense_data.sql.gz  one-command load
│   └── load.sh                     migrations + seed + dump + sequences
├── ml/                common.py ingest.py features.py train.py predict.py
│                      export_model.py enrich_landuse.py
├── app/               Next.js 15 app (see below)
├── tests/             pytest suite (36 tests)
├── docs/              model evaluation, data dictionary, ERD, screenshots
└── README.md
```

## 5. Run it locally

```bash
# 1. Postgres 16
createdb airsense
export DATABASE_URL_DIRECT=postgresql://postgres:postgres@localhost:5432/airsense

# 2. schema + seed + data (one command, ~2 min)
bash database/load.sh

# 3. web app
cd app
cp .env.example .env.local          # set DATABASE_URL, CRON_SECRET
pnpm install
pnpm dev                            # http://localhost:3000

# 4. exercise the daily job by hand
curl -H "Authorization: Bearer $CRON_SECRET" localhost:3000/api/cron/refresh
```

To rebuild the pipeline from scratch instead of loading the dump:

```bash
python3 ml/ingest.py                       # 8 cities, 12 months hourly (~25 min)
python3 ml/enrich_landuse.py               # OSM + WorldPop features (~40 min)
python3 ml/train.py --stage all            # core + LOO + cold-start (~12 min)
python3 ml/export_model.py                 # trees -> app/src/lib/models/*.json
python3 ml/predict.py                      # forecasts + SHAP explanations
cp data/model/metrics.json app/src/data/metrics.json
```

## 6. Deploy to Vercel + Neon — step by step

1. **Push the code.** Create a GitHub repo and push this folder (the `app/`
   directory is the project root for Vercel):
   ```bash
   git init && git add . && git commit -m "AirSense" && git remote add origin <repo> && git push -u origin main
   ```
2. **Import to Vercel.** *Add New → Project → Import Git Repository*, set
   **Root Directory = `app`**, framework Next.js (auto-detected).
3. **Add Neon.** In the project: *Storage → Create Database → Neon* (Vercel
   Marketplace). Vercel injects `DATABASE_URL` (pooled), `DATABASE_URL_UNPOOLED`
   and friends. If your integration names it differently, copy the pooled string
   into `DATABASE_URL`.
4. **Environment variables** (*Settings → Environment Variables*, Production +
   Preview):

   | Key | Value |
   |---|---|
   | `DATABASE_URL` | pooled Neon string (`...-pooler...`) |
   | `DATABASE_URL_DIRECT` | direct (non-pooled) Neon string |
   | `CRON_SECRET` | `openssl rand -hex 32` |
   | `REPORT_SALT` | any random string (hashes reporter IPs) |
   | `FIRMS_MAP_KEY` | optional, NASA FIRMS |

5. **Load the database** (from your laptop, once):
   ```bash
   export DATABASE_URL_DIRECT="postgresql://...neon.tech/neondb?sslmode=require"
   bash database/load.sh
   # -> cities 8 | areas 72 | readings 634,608 | forecasts 10,320
   ```
6. **Redeploy** (*Deployments → ⋯ → Redeploy*) so the build picks up the env
   vars, then open the site.
7. **Trigger the first cron** by hand:
   ```bash
   curl -H "Authorization: Bearer $CRON_SECRET" https://<your-app>.vercel.app/api/cron/refresh
   # {"ok":true,"areas":72,"rows":3456,"nowcastRows":3888,"staleAreas":0,...}
   ```
   Vercel's scheduler then calls it daily at 01:00 UTC (`vercel.json`).
8. **Verify:** home page shows an AQI, `/forecast` shows the 48-hour band and
   SHAP reasons, `/api/coverage` returns per-city completeness, and
   `/about` shows the last job run.

`app/scripts/migrate.mjs` (`node scripts/migrate.mjs`) applies the same
migrations from Node if you prefer that to `psql`.

## 7. Add a city (no code changes)

1. Append to `config/cities.yaml`:
   ```yaml
   - id: jaipur
     name: Jaipur
     state: Rajasthan
     lat: 26.9124
     lon: 75.7873
     bbox: [75.65, 26.75, 75.95, 27.05]   # west, south, east, north
     population: 3100000
     areas:
       - {name: Mansarovar, lat: 26.85, lon: 75.76}
       - {name: Malviya Nagar, lat: 26.85, lon: 75.82}
       # … at least 3, ideally 9
   ```
2. `python3 ml/ingest.py --cities jaipur` (validates the config first, prints a
   coverage report; a city with too little data is reported and can be dropped).
3. `python3 ml/enrich_landuse.py --cities jaipur`, `ml/train.py --stage all`,
   `ml/export_model.py`, `ml/predict.py`.
4. Refresh the dump and reload Neon (`bash database/load.sh`), redeploy.

`tests/test_pipeline.py::TestAddCityWorkflow` runs exactly this workflow against
a temporary config, and `ingest.validate_config` rejects duplicate ids,
out-of-bbox areas and malformed bboxes.

## 8. Retrain and publish

```bash
python3 ml/train.py --stage all && python3 ml/export_model.py
python3 ml/predict.py
cp data/model/metrics.json app/src/data/metrics.json
git commit -am "retrain $(date +%F)" && git push    # Vercel rebuilds
```

`model_registry` keeps every version with its validation MAE, so the About page
can show accuracy **before and after** a retrain; resident reports are compared
with forecasts at report time and summarised in `/insights`.

## 9. Model results (test window 15 Oct – 30 Nov 2026, 8 cities, 72 areas)

| Horizon | LightGBM MAE | Persistence MAE | Ridge | Random forest | Category accuracy |
|---|---|---|---|---|---|
| +1 h | **2.1** | 6.9 | – | – | 96.5 % |
| +6 h | **13.7** | 36.6 | 17.9 | 15.6 | 81.6 % |
| +12 h | **21.3** | 53.1 | – | – | 72.2 % |
| +24 h | **28.1** | 30.8 | 29.1 | 30.3 | 64.9 % |
| +36 h | **38.5** | 65.9 | – | – | 55.9 % |
| +48 h | **41.4** | 45.0 | 43.1 | 45.6 | 53.5 % |

Per-city models win at 6 h in 5/8 cities and at 48 h in 5/8, but the global
model is better on average, so the product serves the global model. Leave-one-
city-out and cold-start curves are in
[docs/model_evaluation_report.md](docs/model_evaluation_report.md).

## 10. Data sources

| Source | Used for | Notes |
|---|---|---|
| Open-Meteo Air Quality (CAMS) | PM2.5, PM10, NO2, SO2, CO, O3 | model grid, not monitors; ~24 h lag |
| Open-Meteo Archive + Forecast | temperature, humidity, wind, rain, pressure, cloud | boundary-layer height is **not** available on the free tier |
| OpenStreetMap (main API, tiled) | road density, green cover, industry share/distance | Overpass mirrors were down during development |
| WorldPop 2020 (1 km) | population density | negative nodata pixels masked |
| `config/calendar.yaml` | Diwali/holidays/exams/festivals | 27 events |
| NASA FIRMS | crop-fire features | needs a free MAP_KEY; features default to 0 |

Coverage: 72 areas × 8,760 hourly rows (1 Dec 2025 – 30 Nov 2026), ≥ 99.9 %
complete per area; `/api/coverage` reports it per city.

## 11. Limitations (read before trusting a number)

- **Model grid, not monitors.** CAMS cells are ~10–25 km, so neighbouring areas
  can share pollutant values; neighbourhood differences come from the static
  features (roads, green cover, industry, population).
- **Forecast weather is uncertain** beyond ~48 h; accuracy drops sharply after
  24 h (MAE 28 → 41).
- **Daily cron on Hobby** means at most one refresh per day; on Pro change the
  schedule to `*/15 * * * *`.
- **Observations lag ~18–24 h** on the free CAMS feed, so live forecasts are
  labelled *stale* with the exact observation time.
- No boundary-layer height, no traffic counts, no real-time FIRMS without a key.
- SHAP reasons are computed offline for the latest issue and carried forward by
  horizon until the next retrain.
- Health advice is general guidance, not medical advice.

## 12. Future work

Per-minute Pro cron, OpenAQ/CPCB station fusion (true measured data), BLH via a
paid weather tier, LSTM/Temporal-Fusion Transformer, SMS/WhatsApp alerts, and
Hindi/Kannada/Tamil localisation.

## 13. Testing

```bash
python3 -m pytest tests -v            # 36 tests: AQI maths, config, add-city, DB integrity, features
cd app && pnpm build                  # type-checks every page and API route
```

Screenshots of every page (desktop and mobile) live in `docs/screenshots/`.
