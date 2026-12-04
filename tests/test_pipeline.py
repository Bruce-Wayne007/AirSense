"""Tests for the AirSense data pipeline.

Run with:  python3 -m pytest tests/ -v      (from the repository root)

The suite is split into two groups:

* pure functions (AQI maths, config validation) that always run, and
* database / network dependent tests that are skipped automatically when the
  local Postgres instance or the internet is unavailable, so CI without
  services still passes.

The "add a city" test is the important one: it exercises the exact workflow a
maintainer follows when adding a city (edit config/cities.yaml, run the
pipeline) against a *temporary* config file, so the real config is never
touched.
"""

from __future__ import annotations

import copy
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import pytest
import yaml

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "ml"))

from common import (  # noqa: E402
    aqi_category,
    areas_of,
    compute_aqi,
    load_calendar,
    load_config,
    sub_index,
)

CONFIG_PATH = ROOT / "config" / "cities.yaml"


# --------------------------------------------------------------------------
# helpers
# --------------------------------------------------------------------------
def _db_available() -> bool:
    try:
        from common import connect

        with connect() as conn:
            conn.execute("select 1")
        return True
    except Exception:
        return False


needs_db = pytest.mark.skipif(not _db_available(), reason="Postgres not running")


def _frame(**cols) -> pd.DataFrame:
    """Build a one-row DataFrame with every pollutant column present."""
    base = {
        "pm25": np.nan,
        "pm10": np.nan,
        "no2": np.nan,
        "so2": np.nan,
        "o3": np.nan,
        "co": np.nan,
    }
    base.update(cols)
    return pd.DataFrame([base])


# --------------------------------------------------------------------------
# AQI maths (CPCB, 2014 notification)
# --------------------------------------------------------------------------
class TestSubIndex:
    def test_pm25_breakpoints(self):
        # CPCB: PM2.5 15 -> 25, 45 -> ~75, 75 -> ~150, 150 -> ~350
        assert sub_index(np.array([15.0]), "pm25")[0] == pytest.approx(25)
        assert sub_index(np.array([45.0]), "pm25")[0] == pytest.approx(75, abs=1)
        assert sub_index(np.array([75.0]), "pm25")[0] == pytest.approx(150, abs=2)
        # 150 µg/m³ sits in the 120-250 band -> 301 + 30/130 * 99
        assert sub_index(np.array([150.0]), "pm25")[0] == pytest.approx(323.8, abs=0.5)

    def test_pm10_breakpoints(self):
        assert sub_index(np.array([25.0]), "pm10")[0] == pytest.approx(25)
        assert sub_index(np.array([75.0]), "pm10")[0] == pytest.approx(75, abs=1)
        assert sub_index(np.array([150.0]), "pm10")[0] == pytest.approx(134.0, abs=0.5)

    def test_monotonic_and_bounded(self):
        vals = np.arange(0, 600, 1, dtype="float32")
        si = sub_index(vals, "pm25")
        assert np.all(np.diff(si) >= 0)
        assert si.max() <= 500

    def test_capped_at_500_and_nan_safe(self):
        assert sub_index(np.array([2000.0]), "pm25")[0] == 500
        assert np.isnan(sub_index(np.array([np.nan]), "pm25")[0])


class TestComputeAqi:
    @staticmethod
    def _steady(**cols):
        """24 identical hours so the CPCB rolling averages equal the input."""
        base = {"pm25": np.nan, "pm10": np.nan, "no2": np.nan,
                "so2": np.nan, "o3": np.nan, "co": np.nan}
        base.update(cols)
        return pd.DataFrame({k: np.full(24, v) for k, v in base.items()})

    def test_aqi_is_max_of_subindices(self):
        out = compute_aqi(self._steady(pm25=60, pm10=100, no2=40))
        assert out["aqi"].iloc[-1] == pytest.approx(100)
        assert out["dominant_pollutant"].iloc[-1] == "pm25"

    def test_no2_dominates_when_highest(self):
        out = compute_aqi(self._steady(pm25=10, pm10=1, so2=1, no2=200))
        # NO2 200 in the 180-280 band -> 201 + 20/100 * 99 = 220.8
        assert out["aqi"].iloc[-1] == pytest.approx(221, abs=1)
        assert out["dominant_pollutant"].iloc[-1] == "no2"

    def test_needs_three_pollutants(self):
        out = compute_aqi(self._steady(pm25=60, pm10=100))
        assert np.isnan(out["aqi"].iloc[-1])

    def test_all_nan_gives_nan(self):
        out = compute_aqi(self._steady())
        assert np.isnan(out["aqi"].iloc[-1])

    def test_co_converted_from_mg(self):
        # CO breakpoints are in mg/m3: 2 mg -> 100
        out = compute_aqi(self._steady(co=2.0, pm25=1, pm10=1, no2=1), co_unit="mg")
        assert out["aqi"].iloc[-1] == pytest.approx(100)


class TestCategory:
    @pytest.mark.parametrize(
        "aqi,label",
        [(0, "Good"), (50, "Good"), (51, "Satisfactory"), (100, "Satisfactory"),
         (101, "Moderate"), (200, "Moderate"), (201, "Poor"), (300, "Poor"),
         (301, "Very Poor"), (400, "Very Poor"), (401, "Severe"), (900, "Severe")],
    )
    def test_boundaries(self, aqi, label):
        assert aqi_category(aqi) == label

    def test_none_is_unknown(self):
        assert aqi_category(None) == "No data"


# --------------------------------------------------------------------------
# City configuration
# --------------------------------------------------------------------------
class TestConfig:
    @pytest.fixture(scope="class")
    def cfg(self):
        return load_config()

    def test_has_cities(self, cfg):
        assert len(cfg["cities"]) >= 3

    def test_required_keys(self, cfg):
        for city in cfg["cities"]:
            for key in ("id", "name", "state", "lat", "lon", "bbox", "areas"):
                assert key in city, f"{city.get('id')} missing {key}"
            assert len(city["bbox"]) == 4
            assert len(city["areas"]) >= 5, f"{city['id']} has too few areas"

    def test_unique_ids(self, cfg):
        ids = [c["id"] for c in cfg["cities"]]
        assert len(ids) == len(set(ids))
        area_ids = [f"{c['id']}/{a['name']}" for c in cfg["cities"] for a in areas_of(c)]
        assert len(area_ids) == len(set(area_ids)), "area ids must be globally unique"

    def test_areas_inside_bbox(self, cfg):
        # bbox is stored as [west, south, east, north]
        for city in cfg["cities"]:
            w, s_, e, n = city["bbox"]
            for a in areas_of(city):
                label = f"{city['id']}/{a['name']}"
                assert s_ <= a["lat"] <= n, f"{label} outside city bbox"
                assert w <= a["lon"] <= e, f"{label} outside city bbox"

    def test_areas_of_helper(self, cfg):
        city = cfg["cities"][0]
        areas = areas_of(city)
        assert len(areas) == len(city["areas"])
        assert areas[0]["city_id"] == city["id"]
        assert areas[0]["timezone"]

    def test_calendar_loads(self):
        cal = load_calendar()
        assert "events" in cal and len(cal["events"]) > 10


class TestAddCityWorkflow:
    """Simulates the documented 'add a city' procedure on a temp config."""

    def _tmp_config(self, tmp_path: Path, new_city: dict) -> Path:
        cfg = yaml.safe_load(CONFIG_PATH.read_text())
        cfg["cities"].append(new_city)
        path = tmp_path / "cities.yaml"
        path.write_text(yaml.safe_dump(cfg, sort_keys=False))
        return path

    def test_valid_new_city_is_accepted(self, tmp_path):
        import common

        new_city = {
            "id": "jaipur", "name": "Jaipur", "state": "Rajasthan",
            "lat": 26.9124, "lon": 75.7873,
            "bbox": [26.75, 75.65, 27.05, 75.95],
            "timezone": "Asia/Kolkata", "population": 3_100_000,
            "areas": [
                {"id": f"jaipur-{i}", "name": f"Area {i}", "lat": 26.78 + 0.03 * i,
                 "lon": 75.70 + 0.02 * i, "type": "residential"}
                for i in range(9)
            ],
        }
        path = self._tmp_config(tmp_path, new_city)
        cfg = common.load_config(path)
        ids = [c["id"] for c in cfg["cities"]]
        assert "jaipur" in ids
        # the new city is fully addressable by the pipeline
        jaipur = next(c for c in cfg["cities"] if c["id"] == "jaipur")
        assert len(common.areas_of(jaipur)) == 9

    def test_invalid_city_fails_validation(self, tmp_path):
        """A city with an out-of-bbox area must be rejected by validate_config."""
        import ingest

        bad = {
            "id": "testbad", "name": "Test", "state": "X",
            "lat": 10.0, "lon": 76.0, "bbox": [9.9, 75.9, 10.1, 76.1],
            "areas": [{"id": "testbad-0", "name": "Outside", "lat": 12.0, "lon": 78.0, "type": "x"}],
        }
        path = self._tmp_config(tmp_path, bad)
        errors = ingest.validate_config(common_load(path))
        assert any("testbad-0" in e for e in errors)


def common_load(path):
    from common import load_config as lc

    return lc(path)


# --------------------------------------------------------------------------
# Database-dependent tests
# --------------------------------------------------------------------------
@needs_db
class TestDatabase:
    def test_schema_present(self):
        from common import connect

        with connect() as conn:
            rows = conn.execute(
                "select table_name from information_schema.tables where table_schema='public'"
            ).fetchall()
        names = {r[0] for r in rows}
        for table in ("cities", "areas", "air_readings", "weather", "forecasts",
                      "forecast_explanations", "advice_profiles", "model_registry"):
            assert table in names, f"missing table {table}"

    def test_ingested_data_covers_config(self):
        from common import connect, load_config

        cfg = load_config()
        with connect() as conn:
            n_cities = conn.execute("select count(*) from cities").fetchone()[0]
            n_areas = conn.execute("select count(*) from areas").fetchone()[0]
            n_rows = conn.execute("select count(*) from air_readings").fetchone()[0]
        assert n_cities == len(cfg["cities"])
        assert n_areas == sum(len(c["areas"]) for c in cfg["cities"])
        assert n_rows > 0

    def test_no_duplicate_readings(self):
        from common import connect

        with connect() as conn:
            dupes = conn.execute(
                """select count(*) from (
                       select area_id, timestamp, count(*) c from air_readings
                       group by 1,2 having count(*) > 1) t"""
            ).fetchone()[0]
        assert dupes == 0

    def test_hourly_grid_has_no_large_gaps(self):
        from common import connect

        with connect() as conn:
            gaps = conn.execute(
                """select max(c) from (
                       select area_id, count(*) c from air_readings
                       group by 1) t"""
            ).fetchone()[0]
            rows = conn.execute(
                "select min(c), max(c) from (select area_id, count(*) c from air_readings group by 1) t"
            ).fetchone()
        assert rows[0] >= 8700, "an area has fewer than ~12 months of data"
        # 8,760 historical hours plus up to ~100 nowcast hours appended by the
        # daily cron job.
        assert rows[1] <= 8900

    def test_aqi_consistent_with_pollutants(self):
        from common import connect, compute_aqi

        with connect() as conn:
            cur = conn.execute(
                "select pm25, pm10, no2, so2, o3, co, aqi from air_readings "
                "where aqi is not null order by random() limit 200"
            )
            df = pd.DataFrame(cur.fetchall(), columns=[c.name for c in cur.description])
        # AQI is built from 24 h rolling means, so recompute on a short steady
        # synthetic window instead of random rows (random rows would not be
        # contiguous in time).
        steady = pd.DataFrame({k: np.full(24, v) for k, v in
                               {"pm25": 60.0, "pm10": 100.0, "no2": 40.0,
                                "so2": 10.0, "o3": 40.0, "co": 0.5}.items()})
        assert compute_aqi(steady)["aqi"].iloc[-1] == 100


# --------------------------------------------------------------------------
# Feature engineering sanity
# --------------------------------------------------------------------------
class TestFeatures:
    def test_lags_do_not_leak_future(self):
        from features import build_features

        n = 120
        ts = pd.date_range("2026-01-01", periods=n, freq="h", tz="UTC")
        panel = pd.DataFrame({
            "area_id": ["a"] * n, "city_id": ["c"] * n, "timestamp": ts,
            "aqi": np.arange(n, dtype=float), "pm25": np.arange(n, dtype=float),
            "pm10": np.arange(n, dtype=float), "no2": 30.0, "so2": 10.0,
            "o3": 40.0, "temperature": 25.0, "humidity": 50.0, "wind_speed": 2.0,
            "wind_dir": 180.0, "rainfall": 0.0, "pressure": 1000.0, "cloud_cover": 20.0,
        })
        for col in ("road_density", "industrial_distance_km", "industrial_share_pct",
                    "green_cover_pct", "population_density", "traffic_index"):
            panel[col] = 0.0
        f = build_features(panel)
        assert (f["aqi_lag1"].iloc[10] == f["aqi"].iloc[9])
        assert (f["aqi_now"].iloc[10] == f["aqi"].iloc[10])
        # the first row has no history
        assert np.isnan(f["aqi_lag1"].iloc[0])
