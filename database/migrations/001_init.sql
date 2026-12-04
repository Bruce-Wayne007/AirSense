-- AirSense schema v1 (PostgreSQL 14+, works unchanged on Neon)
-- Design notes:
--   * Every table that holds city data carries city_id directly or through
--     its parent so that per-city filtering never needs a join.
--   * Hourly history is the only large table. Older-than-12-months rows are
--     aggregated by ml/compact_history.py into a monthly table (see 002).
--   * AQI follows CPCB (India) breakpoints and is computed offline; the
--     database stores the computed value plus the dominant pollutant.

CREATE TABLE IF NOT EXISTS schema_migrations (
    version     text PRIMARY KEY,
    applied_at  timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------- geography
CREATE TABLE cities (
    city_id             text PRIMARY KEY,
    name                text NOT NULL,
    state               text,
    latitude            double precision NOT NULL,
    longitude           double precision NOT NULL,
    timezone            text NOT NULL,
    bounding_box        double precision[] NOT NULL,   -- [w, s, e, n]
    population          bigint,
    data_quality_score  numeric(4,1),
    status              text NOT NULL DEFAULT 'active'
                        CHECK (status IN ('active','limited','paused')),
    created_at          timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE areas (
    area_id             serial PRIMARY KEY,
    city_id             text NOT NULL REFERENCES cities(city_id) ON DELETE CASCADE,
    name                text NOT NULL,
    latitude            double precision NOT NULL,
    longitude           double precision NOT NULL,
    polygon_geojson     jsonb,
    dominant_land_use   text,
    created_at          timestamptz NOT NULL DEFAULT now(),
    UNIQUE (city_id, name)
);

CREATE TABLE stations (
    station_id          text PRIMARY KEY,
    city_id             text NOT NULL REFERENCES cities(city_id) ON DELETE CASCADE,
    area_id             integer REFERENCES areas(area_id) ON DELETE SET NULL,
    name                text NOT NULL,
    latitude            double precision NOT NULL,
    longitude           double precision NOT NULL,
    source              text NOT NULL,               -- open-meteo-cams | cpcb | openaq
    kind                text NOT NULL DEFAULT 'grid_model'
                        CHECK (kind IN ('grid_model','sensor','virtual')),
    status              text NOT NULL DEFAULT 'active'
                        CHECK (status IN ('active','inactive')),
    created_at          timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------- readings
CREATE TABLE air_readings (
    reading_id          bigserial PRIMARY KEY,
    station_id          text NOT NULL REFERENCES stations(station_id) ON DELETE CASCADE,
    area_id             integer NOT NULL REFERENCES areas(area_id) ON DELETE CASCADE,
    timestamp           timestamptz NOT NULL,
    pm25                real,
    pm10                real,
    no2                 real,
    so2                 real,
    co                  real,       -- mg/m3
    o3                  real,
    aqi                 real,
    dominant_pollutant  text,
    quality_flag        text NOT NULL DEFAULT 'ok'
                        CHECK (quality_flag IN ('ok','suspect','missing')),
    is_estimated        boolean NOT NULL DEFAULT false,
    source              text NOT NULL DEFAULT 'open-meteo-cams',
    UNIQUE (area_id, timestamp)
);
CREATE INDEX ON air_readings (area_id, timestamp DESC);
CREATE INDEX ON air_readings (timestamp DESC);
CREATE INDEX ON air_readings (station_id, timestamp DESC);

CREATE TABLE weather (
    id                  bigserial PRIMARY KEY,
    area_id             integer NOT NULL REFERENCES areas(area_id) ON DELETE CASCADE,
    timestamp           timestamptz NOT NULL,
    temperature         real,
    humidity            real,
    wind_speed          real,       -- km/h
    wind_dir            real,       -- degrees, meteorological (from)
    rainfall            real,       -- mm/h
    pressure            real,       -- hPa
    cloud_cover         real,       -- %
    is_forecast         boolean NOT NULL DEFAULT false,
    UNIQUE (area_id, timestamp, is_forecast)
);
CREATE INDEX ON weather (area_id, timestamp DESC);
CREATE INDEX ON weather (timestamp DESC);

CREATE TABLE fire_events (
    event_id            bigserial PRIMARY KEY,
    city_id             text NOT NULL REFERENCES cities(city_id) ON DELETE CASCADE,
    timestamp           timestamptz NOT NULL,
    latitude            double precision NOT NULL,
    longitude           double precision NOT NULL,
    distance_km         real,
    intensity           real,       -- fire radiative power (MW)
    source              text NOT NULL DEFAULT 'nasa-firms'
);
CREATE INDEX ON fire_events (city_id, timestamp DESC);

CREATE TABLE calendar_events (
    event_id            serial PRIMARY KEY,
    date                date NOT NULL,
    city_id             text REFERENCES cities(city_id) ON DELETE CASCADE, -- NULL = nationwide
    name                text NOT NULL,
    type                text NOT NULL CHECK (type IN ('holiday','festival','exam','season')),
    expected_impact     text,
    impact_weight       real NOT NULL DEFAULT 0.2,
    UNIQUE (date, name, city_id)
);
CREATE INDEX ON calendar_events (date);

CREATE TABLE area_features (
    area_id                integer PRIMARY KEY REFERENCES areas(area_id) ON DELETE CASCADE,
    road_density           real,   -- km of major road per km2
    traffic_index          real,   -- class-weighted road density
    industrial_distance_km real,
    industrial_share_pct   real,
    green_cover_pct        real,
    population_density     real,   -- people per km2 (WorldPop 2020)
    source                 text,
    updated_at             timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------- forecasts
CREATE TABLE model_registry (
    model_version       text PRIMARY KEY,
    scope               text NOT NULL CHECK (scope IN ('global','city')),
    city_id             text REFERENCES cities(city_id) ON DELETE CASCADE,
    horizon_hours       integer NOT NULL,
    algorithm           text NOT NULL,
    trained_on          daterange NOT NULL,
    mae                 real,
    rmse                real,
    category_accuracy   real,
    n_training_rows     bigint,
    params              jsonb,
    artifact_path       text,
    created_at          timestamptz NOT NULL DEFAULT now(),
    is_active           boolean NOT NULL DEFAULT false
);

CREATE TABLE forecasts (
    forecast_id         bigserial PRIMARY KEY,
    area_id             integer NOT NULL REFERENCES areas(area_id) ON DELETE CASCADE,
    issued_at           timestamptz NOT NULL,
    target_time         timestamptz NOT NULL,
    horizon_hours       integer NOT NULL,
    predicted_aqi       real NOT NULL,
    lower_bound         real,
    upper_bound         real,
    predicted_pm25      real,
    category            text NOT NULL,
    model_version       text REFERENCES model_registry(model_version) ON DELETE SET NULL,
    is_stale            boolean NOT NULL DEFAULT false,
    UNIQUE (area_id, issued_at, target_time)
);
CREATE INDEX ON forecasts (area_id, target_time);
CREATE INDEX ON forecasts (issued_at DESC);

CREATE TABLE forecast_explanations (
    forecast_id         bigint NOT NULL REFERENCES forecasts(forecast_id) ON DELETE CASCADE,
    rank                smallint NOT NULL CHECK (rank BETWEEN 1 AND 3),
    driver_name         text NOT NULL,
    plain_english_reason text NOT NULL,
    impact_value        real NOT NULL,
    PRIMARY KEY (forecast_id, rank)
);

-- ---------------------------------------------------------------- product
CREATE TABLE advice_profiles (
    profile_id          text PRIMARY KEY,
    name                text NOT NULL,
    description         text NOT NULL,
    icon                text,
    aqi_threshold_rules jsonb NOT NULL,  -- {good:[..], moderate:[..], ...}
    advice_text         jsonb NOT NULL,  -- {category: {do:[], dont:[]}}
    sort_order          integer NOT NULL DEFAULT 0
);

CREATE TABLE user_reports (
    report_id           bigserial PRIMARY KEY,
    area_id             integer NOT NULL REFERENCES areas(area_id) ON DELETE CASCADE,
    city_id             text NOT NULL REFERENCES cities(city_id) ON DELETE CASCADE,
    timestamp           timestamptz NOT NULL DEFAULT now(),
    smell_visibility_rating smallint NOT NULL CHECK (smell_visibility_rating BETWEEN 1 AND 5),
    symptom_note        text CHECK (char_length(symptom_note) <= 280),
    observed_aqi_band   text,
    ip_hash             text,
    created_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON user_reports (city_id, timestamp DESC);
CREATE INDEX ON user_reports (ip_hash, created_at DESC);

CREATE TABLE city_metrics (
    id                  bigserial PRIMARY KEY,
    city_id             text NOT NULL REFERENCES cities(city_id) ON DELETE CASCADE,
    model_version       text NOT NULL,
    horizon_hours       integer NOT NULL,
    mae                 real,
    rmse                real,
    category_accuracy   real,
    baseline_mae        real,
    n_rows              integer,
    evaluated_at        timestamptz NOT NULL DEFAULT now(),
    UNIQUE (city_id, model_version, horizon_hours)
);

CREATE TABLE job_runs (
    run_id              bigserial PRIMARY KEY,
    job_name            text NOT NULL,
    started_at          timestamptz NOT NULL DEFAULT now(),
    finished_at         timestamptz,
    status              text NOT NULL DEFAULT 'running'
                        CHECK (status IN ('running','success','failed','partial')),
    rows_updated        integer DEFAULT 0,
    error_note          text
);
CREATE INDEX ON job_runs (job_name, started_at DESC);

-- Monthly rollup used to keep the hourly table small on long-lived installs.
CREATE TABLE air_readings_monthly (
    area_id             integer NOT NULL REFERENCES areas(area_id) ON DELETE CASCADE,
    month               date NOT NULL,
    avg_aqi             real,
    max_aqi             real,
    p95_aqi             real,
    avg_pm25            real,
    days_covered        smallint,
    PRIMARY KEY (area_id, month)
);

-- Fast "current air" lookup used by the home page and API.
CREATE VIEW latest_readings AS
SELECT DISTINCT ON (r.area_id)
       r.area_id, r.aqi, r.pm25, r.pm10, r.no2, r.so2, r.co, r.o3,
       r.dominant_pollutant, r.timestamp, r.is_estimated, r.quality_flag
FROM air_readings r
ORDER BY r.area_id, r.timestamp DESC;
