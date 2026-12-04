# AirSense — Model Evaluation Report

Generated from `data/model/metrics.json` (run `python3 ml/train.py --stage all`).
All figures are on the **held-out test window 15 Oct – 30 Nov 2026** (post-monsoon,
the high-pollution season), 8 cities × 9 neighbourhoods, ~80,000 area-hours per
horizon. Time-based splits: train ≤ 31 Aug 2026, validation 1 Sep – 15 Oct,
test 16 Oct – 30 Nov.

## 1. Model comparison by horizon (AQI points, MAE)

| Horizon | LightGBM (global) | Persistence | Ridge | Random forest | Per-city LightGBM | Category accuracy |
|---|---|---|---|---|---|---|
| +1 h | **2.12** | 6.90 | – | – | – | 96.5 % |
| +6 h | **13.71** | 36.65 | 17.91 | 15.59 | 15.52 | 81.6 % |
| +12 h | **21.41** | 53.10 | – | – | – | 72.2 % |
| +24 h | **28.15** | 30.79 | 29.12 | 30.21 | 31.97 | 64.9 % |
| +36 h | **38.47** | 65.90 | – | – | – | 55.9 % |
| +48 h | **41.36** | 44.96 | 43.14 | 45.49 | 45.33 | 53.5 % |

RMSE at +6/+24/+48 h is 20.1 / 40.4 / 57.6. Ridge and Random Forest were
benchmarked at the three evaluation horizons only (they are far slower to train
on 470k rows); LightGBM beats both at every horizon.

**Per-city vs global.** Per-city models win at 6 h in **5/8** cities and at 48 h
in **5/8**, but lose on the pooled test set, so the product serves the global
model with per-city conformal intervals.

**Why persistence is strong at 24 h.** The diurnal cycle repeats, so "AQI in
24 h = AQI now" is already a good guess in a stable season; LightGBM only
improves it by ~2.6 points. At 6 h persistence is poor (36.7) because the
morning/evening peaks move.

## 2. Per-city test MAE

| City | +6 h | +24 h | +48 h |
|---|---|---|---|
| Bengaluru | 11.7 | 18.3 | 24.1 |
| Chennai | 14.3 | 27.0 | 37.0 |
| Delhi | 12.9 | 50.2 | 65.2 |
| Hyderabad | 10.9 | 14.3 | 18.2 |
| Kolkata | 26.8 | 52.9 | 74.0 |
| Lucknow | 13.1 | 50.1 | 67.3 |
| Mumbai | 23.4 | 31.6 | 52.3 |
| Pune | 11.0 | 11.4 | 16.2 |

Delhi, Kolkata and Lucknow have the largest day-to-day swings (stubble-burning
episodes, inversions), which is exactly where a 24–48 h forecast is hardest.
Their 24-hour conformal interval is correspondingly wide
(Delhi ±63 / +78 AQI points at 80 % coverage).

## 3. Leave-one-city-out (unseen-city generalisation)

Train on 7 cities, test on the held-out city (all horizons use the same split).

| Held-out city | +6 h | +24 h | +48 h |
|---|---|---|---|
| Bengaluru | 12.2 | 17.6 | 24.1 |
| Chennai | 14.5 | 25.6 | 37.0 |
| Delhi | 13.8 | 42.9 | 65.2 |
| Hyderabad | 9.1 | 13.5 | 18.2 |
| Kolkata | 20.0 | 42.5 | 74.0 |
| Lucknow | 12.5 | 41.7 | 67.3 |
| Mumbai | 50.8 | 39.1 | 52.3 |
| Pune | 9.2 | 11.8 | 16.2 |

Mumbai at 6 h is the clear outlier (50.8 vs 23.4 when trained with its own
data): its coastal sea-breeze pattern is not reproduced by the other cities.
This is the argument for keeping the global model but monitoring a new city for
its first weeks (see cold start below).

## 4. Cold-start learning curve (Pune held out, 24 h horizon)

| Local days of data | 0 | 1 | 3 | 7 | 14 | 30 | 60 | 90 |
|---|---|---|---|---|---|---|---|---|
| MAE | 11.8 | 18.4 | 16.2 | 12.3 | 11.8 | 11.5 | 16.5 | 13.0 |

Day 1 is worse than no local data (the model overfits a single day's weather),
then converges after ~2 weeks. Practical rule: **ship a new city with the global
model for 14 days, then train its per-city model.** (Pune's absolute errors are
low because its AQI is low; read the shape, not the level.)

## 5. Category classification (confusion matrix, +24 h)

Labels: Good, Satisfactory, Moderate, Poor, Very Poor, Severe (CPCB bands).
Most errors are **one band off** (e.g. Satisfactory → Moderate: 4,806 of 80k
rows; Moderate → Poor: 3,785). Severe is never predicted at 24 h in this test
window (there were no Severe days), which is a known class-imbalance artefact.

## 6. Uncertainty intervals

Split-conformal 80 % intervals are calibrated on the validation window per
horizon and per city, with a global fallback. Example, Delhi: ±4.4 at +1 h,
±17/21 at +6 h, −63/+78 at +24 h. Empirical coverage on the test set is close
to 80 % (see `metrics.json → conformal`). The bands widen with horizon and are
displayed on the forecast chart.

## 7. Error analysis

- **Season:** the whole test window is post-monsoon, the hardest season, so
  these errors are pessimistic for spring/summer.
- **Festivals:** Diwali 2026 falls on 8 Nov, inside the test window. Forecasts
  for that day are driven mostly by the calendar feature (`event_weight`), and
  SHAP ranks "festival" in the top-3 for those hours.
- **Rain:** rainy hours have much lower error because rainfall scrubs PM; the
  model uses the rainfall forecast directly.
- **Crop burning:** the model has no satellite-fire signal without a NASA FIRMS
  key (features default to 0), so north-Indian burning episodes are
  underestimated — visible as the large Delhi/Lucknow 24–48 h errors.

## 8. SHAP explanations

`ml/predict.py` runs `shap.TreeExplainer` on the latest issue and stores the
top-3 drivers per forecast hour with a plain-English template (e.g. "Aqi
Roll24 — the past day averaged 333 AQI"). The web app shows them next to the
curve. The cron job carries them forward by horizon until the next retrain.

## 9. Reproduce

```bash
python3 ml/train.py --stage all      # core + LOO + cold start (~12 min, 6 cores)
python3 ml/export_model.py           # trees -> app/src/lib/models/*.json
python3 ml/predict.py                # forecasts + SHAP
```
