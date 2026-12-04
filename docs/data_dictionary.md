# AirSense — Data Dictionary

Schema: `database/migrations/001_init.sql`. ERD: `docs/erd.png`.
Units: pollutants in µg/m³ except CO (mg/m³); AQI is the CPCB 0–500 index;
temperatures °C; wind km/h; rainfall mm/h.

## cities
| Column | Type | Notes |
|---|---|---|
| city_id | text PK | slug from `cities.yaml` (e.g. `delhi`) |
| name, state | text | display name and state |
| latitude, longitude | double | city centre |
| timezone | text | `Asia/Kolkata` |
| bounding_box | double[] | `[west, south, east, north]` |
| population | int | census projection |
| data_quality_score | real | % completeness from `ingest.coverage_report` |
| status | text | `active` / `insufficient_data` |

## areas
| Column | Type | Notes |
|---|---|---|
| area_id | serial PK | |
| city_id | text FK → cities | |
| name | text | neighbourhood (unique per city) |
| latitude, longitude | double | grid point used for the CAMS lookup |
| area_type | text | residential / commercial / industrial / mixed |

## stations
One synthetic "grid station" per area (source `open-meteo-cams`, kind
`grid_model`) so that readings keep a station foreign key and real CPCB
stations can be added later without a schema change.

## air_readings
| Column | Type | Notes |
|---|---|---|
| reading_id | bigserial PK | |
| station_id / area_id | FK | area is the query key |
| timestamp | timestamptz | UTC, hourly, unique with area_id |
| pm25, pm10, no2, so2, co, o3 | real | raw CAMS concentrations |
| aqi | real | CPCB AQI (max sub-index, ≥ 3 pollutants) |
| dominant_pollutant | text | pollutant driving the AQI |
| quality_flag | text | `ok` / `suspect` / `missing` |
| is_estimated | bool | true for model-grid or interpolated values |
| source | text | `open-meteo-cams` (offline) or `open-meteo-cams-nowcast` (cron) |

Indexes: `(area_id, timestamp DESC)`, `(timestamp)`, `(station_id, timestamp DESC)`.

## weather
Hourly ERA5/IFS values per area: temperature, humidity, wind_speed, wind_dir,
rainfall, pressure, cloud_cover. Boundary-layer height is not available on the
free Open-Meteo tier.

## area_features
Static, per-area OSM/WorldPop features: road_density (km/km²), traffic_index
(weighted road class), industrial_distance_km, industrial_share_pct,
green_cover_pct, population_density (people/km²), plus provenance columns.

## calendar_events
date, city_id (NULL = nationwide), name, type (holiday/festival/exam/season),
impact_weight (0–1, used as a model feature).

## fire_events
NASA FIRMS detections within 150 km of a city: timestamp, lat/lon, distance_km,
intensity (fire radiative power). Empty without a FIRMS key.

## forecasts
| Column | Notes |
|---|---|
| issued_at | issue hour (always "now" in the live job) |
| target_time, horizon_hours | 1–48 |
| predicted_aqi, predicted_pm25 | point forecast |
| lower_bound, upper_bound | 80 % conformal interval |
| category | CPCB band of the point forecast |
| model_version | FK → model_registry |
| is_stale | true when observations lagged and were padded forward |

Unique `(area_id, issued_at, target_time)`; the job keeps the 3 newest issues.

## forecast_explanations
Top-3 SHAP drivers per forecast (composite PK forecast_id + rank), with
driver_name, impact_value and a plain-English sentence.

## advice_profiles
5 profiles (runner, child, elder, asthma, rider) × 6 AQI categories of
`{"do": [...], "dont": [...]}` JSON.

## user_reports
Resident feedback: area_id, city_id, timestamp, smell_visibility_rating (1–5),
symptom_note, observed_aqi_band (the CPCB band the resident thinks it is) and a
salted hash of the IP used for rate limiting (5 reports/hour/device). No
personal data is stored; `/insights` compares the reported bands with the
forecast band for the same hour.

## model_registry
One row per trained model version: scope (global/per-city), horizon, algorithm,
training date range, MAE/RMSE/category accuracy, params (JSONB), artifact path,
is_active. Forecasts reference the version that produced them.

## city_metrics
Evaluation history per city, model_version and horizon (MAE, RMSE, category
accuracy, baseline MAE, n_rows, evaluated_at) — used by the About page's
"before vs after retraining" view.

## air_readings_monthly
Rollup (avg/max/p95 AQI, avg PM2.5, days covered) so historical charts never
scan the raw table; kept fresh by the `refresh_monthly_rollup` SQL function.

## job_runs
Audit trail (job_name, started_at, finished_at, status, rows_updated,
error_note) for ingestion, training, prediction and the cron refresh. The note
records area count, nowcast rows, latest observation age, staleness and
duration.
