"""Train, compare and evaluate AQI forecast models (offline only).

    python ml/train.py --stage core        # global + per-city + baselines
    python ml/train.py --stage loo         # leave-one-city-out
    python ml/train.py --stage coldstart   # learning curve for a new city
    python ml/train.py --stage all

Outputs
    data/models/global_h{h}.txt      LightGBM boosters (one per horizon knot)
    data/models/percity_{c}_h{h}.txt per-city comparison models
    data/model/metrics.json          everything the app and README report
    data/model/features.json         feature list for the TypeScript predictor
    model_registry / city_metrics    rows in Postgres
"""
from __future__ import annotations

import argparse
import json
import time

import lightgbm as lgb
import numpy as np
import pandas as pd
from sklearn.ensemble import RandomForestRegressor
from sklearn.linear_model import Ridge
from sklearn.metrics import confusion_matrix
from sklearn.preprocessing import StandardScaler

from common import MODEL_DIR, ROOT, aqi_category, connect, json_safe, load_config, log_job
from features import (EVAL_HORIZONS, FEATURES, HORIZONS, build_features, horizon_frame,
                      load_calendar_frame, load_fire_daily, load_panel)

MODEL_OUT = ROOT / "data" / "model"
MODEL_OUT.mkdir(parents=True, exist_ok=True)
CATEGORIES = ["Good", "Satisfactory", "Moderate", "Poor", "Very Poor", "Severe"]

LGB_PARAMS = dict(
    objective="regression_l1", metric="mae", learning_rate=0.05,
    num_leaves=63, min_child_samples=50, feature_fraction=0.8,
    bagging_fraction=0.8, bagging_freq=1, lambda_l2=1.0,
    n_estimators=450, n_jobs=6, verbose=-1,
)

SPLIT = {"train_end": "2026-08-31", "val_end": "2026-10-15"}


def metrics(y, p) -> dict:
    y = np.asarray(y, dtype=float)
    p = np.asarray(p, dtype=float)
    m = np.isfinite(y) & np.isfinite(p)
    y, p = y[m], p[m]
    if len(y) == 0:
        return {"mae": None, "rmse": None, "n": 0, "category_accuracy": None}
    err = p - y
    cat_true = np.array([aqi_category(v) for v in y])
    cat_pred = np.array([aqi_category(v) for v in p])
    return {
        "mae": round(float(np.mean(np.abs(err))), 2),
        "rmse": round(float(np.sqrt(np.mean(err ** 2))), 2),
        "n": int(len(y)),
        "category_accuracy": round(float(np.mean(cat_true == cat_pred)), 3),
    }


def season_of(month: int) -> str:
    if month in (12, 1, 2):
        return "winter"
    if month in (3, 4, 5):
        return "summer"
    if month in (6, 7, 8, 9):
        return "monsoon"
    return "post-monsoon"


def split_frames(df: pd.DataFrame):
    train = df[df["timestamp"] <= SPLIT["train_end"]]
    val = df[(df["timestamp"] > SPLIT["train_end"]) & (df["timestamp"] <= SPLIT["val_end"])]
    test = df[df["timestamp"] > SPLIT["val_end"]]
    return train, val, test


def fit_lgb(train: pd.DataFrame, val: pd.DataFrame, params=None) -> lgb.LGBMRegressor:
    p = dict(LGB_PARAMS)
    if params:
        p.update(params)
    model = lgb.LGBMRegressor(**p)
    model.fit(
        train[FEATURES], train["target"],
        eval_set=[(val[FEATURES], val["target"])],
        eval_metric="mae",
        callbacks=[lgb.early_stopping(40, verbose=False)],
    )
    return model


def conformal_offsets(model, val: pd.DataFrame, min_rows: int = 200) -> dict:
    """Split-conformal 80 % interval offsets from held-out residuals.

    Returns signed residual quantiles (q10, q90) globally and per city, so the
    band width reflects each city's error distribution. Predictions outside
    [0, 500] are clipped at render time.
    """
    if len(val) < min_rows:
        return {"global": [-30.0, 30.0]}
    resid = val["target"].to_numpy() - model.predict(val[FEATURES])
    out = {"global": [round(float(np.quantile(resid, 0.1)), 1),
                      round(float(np.quantile(resid, 0.9)), 1)]}
    for city, grp in val.groupby("city_id"):
        if len(grp) < min_rows:
            continue
        r = grp["target"].to_numpy() - model.predict(grp[FEATURES])
        out[city] = [round(float(np.quantile(r, 0.1)), 1),
                     round(float(np.quantile(r, 0.9)), 1)]
    return out


def run_core(feat, cfg):
    report = {"generated_at": pd.Timestamp.utcnow().isoformat(), "split": SPLIT,
              "horizons": {}, "conformal": {}, "models": {}}
    registry_rows, city_rows = [], []

    for h in HORIZONS:
        hf = horizon_frame(feat, h)
        train, val, test = split_frames(hf)
        train = train.dropna(subset=["target"])
        val = val.dropna(subset=["target"])
        test = test.dropna(subset=["target"])
        print(f"\n== horizon {h}h  train={len(train):,} val={len(val):,} test={len(test):,}")

        res = {"baseline_persistence": metrics(test["target"], test["aqi_now"])}

        if h in EVAL_HORIZONS:
            # Ridge (scaled, median-imputed)
            Xtr = train[FEATURES].astype("float32")
            med = Xtr.median().fillna(0)
            sc = StandardScaler().fit(Xtr.fillna(med).fillna(0))
            ridge = Ridge(alpha=1.0).fit(sc.transform(Xtr.fillna(med).fillna(0)), train["target"])
            Xte = test[FEATURES].astype("float32").fillna(med).fillna(0)
            res["ridge"] = metrics(test["target"], ridge.predict(sc.transform(Xte)))

            sub = train.sample(n=min(len(train), 100_000), random_state=42)
            rf = RandomForestRegressor(n_estimators=100, max_depth=16, min_samples_leaf=5,
                                       n_jobs=6, random_state=42)
            rf.fit(sub[FEATURES].fillna(med).fillna(0), sub["target"])
            res["random_forest"] = metrics(test["target"], rf.predict(Xte))
            print(f"   persistence {res['baseline_persistence']['mae']}  ridge {res['ridge']['mae']}  "
                  f"rf {res['random_forest']['mae']}")

        t0 = time.time()
        model = fit_lgb(train, val)
        pred = model.predict(test[FEATURES])
        res["global_lgbm"] = metrics(test["target"], pred)
        res["global_lgbm"]["best_iteration"] = int(model.best_iteration_ or model.n_estimators)
        res["global_lgbm"]["train_seconds"] = round(time.time() - t0, 1)
        print(f"   global lgbm MAE {res['global_lgbm']['mae']} ({res['global_lgbm']['train_seconds']}s)")
        model.booster_.save_model(str(MODEL_DIR / f"global_h{h}.txt"))

        # calibration set is the validation window (never the test window)
        report["conformal"][str(h)] = conformal_offsets(model, val)

        if h not in EVAL_HORIZONS:
            report["horizons"][str(h)] = res
            registry_rows.append((f"global-lgbm-h{h}", "global", None, h, "LightGBM",
                                  f"[{cfg['history']['start']},{SPLIT['train_end']}]",
                                  res["global_lgbm"]["mae"], res["global_lgbm"]["rmse"],
                                  res["global_lgbm"]["category_accuracy"], len(train),
                                  json.dumps({"params": LGB_PARAMS}), f"data/models/global_h{h}.txt"))
            continue

        # per-city LightGBM
        city_metrics, pred_by_city = {}, {}
        for city_id, te in test.groupby("city_id"):
            tr = train[train["city_id"] == city_id]
            va = val[val["city_id"] == city_id]
            if len(tr) < 2000 or len(te) < 200:
                continue
            m = fit_lgb(tr, va if len(va) else tr, {"n_estimators": 300})
            p = m.predict(te[FEATURES])
            pred_by_city[city_id] = (te, p)
            cm = metrics(te["target"], p)
            cm["baseline_mae"] = metrics(te["target"], te["aqi_now"])["mae"]
            city_metrics[city_id] = cm
            city_rows.append((city_id, f"percity-lgbm-h{h}", h, cm["mae"], cm["rmse"],
                              cm["category_accuracy"], cm["baseline_mae"], cm["n"]))
            m.booster_.save_model(str(MODEL_DIR / f"percity_{city_id}_h{h}.txt"))
        res["per_city_lgbm"] = city_metrics
        if pred_by_city:
            te_all = pd.concat([te for te, _ in pred_by_city.values()])
            p_all = np.concatenate([p for _, p in pred_by_city.values()])
            res["per_city_combined"] = metrics(te_all["target"], p_all)
            better = sum(1 for c in city_metrics.values() if c["mae"] < res["global_lgbm"]["mae"])
            res["per_city_wins"] = f"{better}/{len(city_metrics)} cities"

        res["global_by_city"] = {}
        for city_id, te in test.groupby("city_id"):
            pm = metrics(te["target"], model.predict(te[FEATURES]))
            pm["baseline_mae"] = metrics(te["target"], te["aqi_now"])["mae"]
            res["global_by_city"][city_id] = pm
            city_rows.append((city_id, f"global-lgbm-h{h}", h, pm["mae"], pm["rmse"],
                              pm["category_accuracy"], pm["baseline_mae"], pm["n"]))

        test_season = test["timestamp"].dt.month.map(season_of)
        res["by_season"] = {}
        for s in sorted(test_season.unique()):
            mask = test_season == s
            if mask.sum() < 50:
                continue
            res["by_season"][s] = metrics(test.loc[mask, "target"], model.predict(test.loc[mask, FEATURES]))

        cat_true = [aqi_category(v) for v in test["target"]]
        cat_pred = [aqi_category(v) for v in pred]
        res["confusion_matrix"] = {"labels": CATEGORIES,
                                   "matrix": confusion_matrix(cat_true, cat_pred, labels=CATEGORIES).tolist()}

        report["horizons"][str(h)] = res
        registry_rows.append((f"global-lgbm-h{h}", "global", None, h, "LightGBM",
                              f"[{cfg['history']['start']},{SPLIT['train_end']}]",
                              res["global_lgbm"]["mae"], res["global_lgbm"]["rmse"],
                              res["global_lgbm"]["category_accuracy"], len(train),
                              json.dumps({"params": LGB_PARAMS}), f"data/models/global_h{h}.txt"))

    report["models"] = {
        "global": "LightGBM, one model per horizon knot, trained on all cities",
        "per_city": "LightGBM per city, compared against the global model at 6/24/48 h",
        "baseline": "Persistence: forecast = current AQI",
        "interval": "Split-conformal 80% intervals calibrated on the validation window",
    }
    # Companion PM2.5 models (global, same features and split)
    for h in HORIZONS:
        hf = horizon_frame(feat, h)
        train, val, _ = split_frames(hf)
        # horizon_frame() already has a "target" (AQI) column; drop it before
        # renaming the PM2.5 target so LightGBM gets a single label column.
        train = train.dropna(subset=["target_pm25"]).drop(columns=["target"]).rename(
            columns={"target_pm25": "target"})
        val = val.dropna(subset=["target_pm25"]).drop(columns=["target"]).rename(
            columns={"target_pm25": "target"})
        m = fit_lgb(train, val if len(val) else train)
        m.booster_.save_model(str(MODEL_DIR / f"global_pm25_h{h}.txt"))
        print(f"   pm2.5 {h}h trained")
    return report, registry_rows, city_rows


def run_loo(feat, cfg):
    out = {}
    for h in EVAL_HORIZONS:
        hf = horizon_frame(feat, h).dropna(subset=["target"])
        out[str(h)] = {}
        for city in sorted(hf["city_id"].unique()):
            train = hf[(hf["city_id"] != city) & (hf["timestamp"] <= SPLIT["train_end"])]
            val = hf[(hf["city_id"] != city) & (hf["timestamp"] > SPLIT["train_end"])
                     & (hf["timestamp"] <= SPLIT["val_end"])]
            test = hf[(hf["city_id"] == city) & (hf["timestamp"] > SPLIT["val_end"])]
            if len(test) < 100:
                continue
            model = fit_lgb(train, val if len(val) else train, {"n_estimators": 300})
            m = metrics(test["target"], model.predict(test[FEATURES]))
            m["baseline_mae"] = metrics(test["target"], test["aqi_now"])["mae"]
            out[str(h)][city] = m
            print(f"  LOO {h}h {city:<10} MAE {m['mae']:>6}  baseline {m['baseline_mae']}")
    return out


def run_coldstart(feat, cfg, city: str):
    h = 24
    hf = horizon_frame(feat, h).dropna(subset=["target"])
    others = hf[(hf["city_id"] != city) & (hf["timestamp"] <= SPLIT["train_end"])]
    val = hf[(hf["city_id"] != city) & (hf["timestamp"] > SPLIT["train_end"])
             & (hf["timestamp"] <= SPLIT["val_end"])]
    test = hf[(hf["city_id"] == city) & (hf["timestamp"] > SPLIT["val_end"])]
    if len(test) < 100:
        return {"city": city, "error": "no test rows"}
    city_df = hf[hf["city_id"] == city].sort_values("timestamp")
    global_model = fit_lgb(others, val if len(val) else others, {"n_estimators": 300})
    base = metrics(test["target"], global_model.predict(test[FEATURES]))
    base["baseline_mae"] = metrics(test["target"], test["aqi_now"])["mae"]

    curve = []
    for days in (0, 1, 3, 7, 14, 30, 60, 90):
        start = city_df["timestamp"].min()
        cut = start + pd.Timedelta(days=days)
        tr = city_df[city_df["timestamp"] <= cut]
        if days == 0:
            m = global_model
        elif len(tr) < 24:
            continue
        else:
            m = fit_lgb(tr, tr.iloc[-max(len(tr) // 5, 24):], {"n_estimators": 250})
        pm = metrics(test["target"], m.predict(test[FEATURES]))
        curve.append({"days": days, "mae": pm["mae"], "category_accuracy": pm["category_accuracy"]})
        print(f"  cold-start {days:>2}d MAE {pm['mae']}")
    return {"city": city, "horizon": h, "no_local_data": base, "curve": curve}


def persist(conn, registry_rows, city_rows):
    with conn.cursor() as cur:
        cur.execute("UPDATE model_registry SET is_active = false")
        for r in registry_rows:
            cur.execute(
                """INSERT INTO model_registry (model_version, scope, city_id, horizon_hours, algorithm,
                       trained_on, mae, rmse, category_accuracy, n_training_rows, params,
                       artifact_path, is_active)
                   VALUES (%s,%s,%s,%s,%s,%s::daterange,%s,%s,%s,%s,%s::jsonb,%s,true)
                   ON CONFLICT (model_version) DO UPDATE SET
                     mae=EXCLUDED.mae, rmse=EXCLUDED.rmse,
                     category_accuracy=EXCLUDED.category_accuracy,
                     n_training_rows=EXCLUDED.n_training_rows, is_active=true,
                     created_at=now()""", r)
        for c in city_rows:
            cur.execute(
                """INSERT INTO city_metrics (city_id, model_version, horizon_hours, mae, rmse,
                       category_accuracy, baseline_mae, n_rows, evaluated_at)
                   VALUES (%s,%s,%s,%s,%s,%s,%s,%s,now())
                   ON CONFLICT (city_id, model_version, horizon_hours) DO UPDATE SET
                     mae=EXCLUDED.mae, rmse=EXCLUDED.rmse,
                     category_accuracy=EXCLUDED.category_accuracy,
                     baseline_mae=EXCLUDED.baseline_mae, n_rows=EXCLUDED.n_rows,
                     evaluated_at=now()""", c)
    conn.commit()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--stage", default="core", choices=["core", "loo", "coldstart", "all"])
    args = ap.parse_args()

    cfg = load_config()
    conn = connect()
    print("loading panel ...")
    panel = load_panel(conn)
    cal = load_calendar_frame(conn)
    fires = load_fire_daily(conn)
    print(f"  {len(panel):,} area-hours, {panel['area_id'].nunique()} areas")
    feat = build_features(panel, cal, fires)

    metrics_path = MODEL_OUT / "metrics.json"
    report = json.loads(metrics_path.read_text()) if metrics_path.exists() else {}

    if args.stage in ("core", "all"):
        rep, reg, cities = run_core(feat, cfg)
        report.update(rep)
        persist(conn, reg, cities)

    if args.stage in ("loo", "all"):
        report["leave_one_city_out"] = run_loo(feat, cfg)

    if args.stage in ("coldstart", "all"):
        report["cold_start"] = run_coldstart(feat, cfg, city=cfg["cities"][-1]["id"])

    report["features"] = FEATURES
    metrics_path.write_text(json.dumps(json_safe(report), indent=2))
    (MODEL_OUT / "features.json").write_text(json.dumps({"features": FEATURES, "horizons": HORIZONS,
                                                         "evalHorizons": EVAL_HORIZONS}, indent=2))
    log_job(conn, f"train-{args.stage}", "success", 0, "model training complete")
    print("wrote", metrics_path)


if __name__ == "__main__":
    main()
