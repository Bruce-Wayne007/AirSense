"""Export the LightGBM boosters to a compact JSON tree format for the
TypeScript predictor used by the Vercel cron refresh.

    python ml/export_model.py

Writes app/src/lib/models/model_h{h}.json and pm25_h{h}.json plus features.json.
The format is flat arrays so parsing in a serverless function is fast:

    { "knot": 24, "features": [...], "trees": [
        {"f": [...], "t": [...], "l": [...], "r": [...], "v": [...], "dl": [...]}
    ] }

Leaf nodes have f = -1 and store the value in v. Internal nodes store the split
feature index, threshold, left/right child index and default_left flag.
"""
from __future__ import annotations

import json
from pathlib import Path

import lightgbm as lgb

from common import MODEL_DIR, ROOT
from features import FEATURES, HORIZONS

OUT = ROOT / "app" / "src" / "lib" / "models"
OUT.mkdir(parents=True, exist_ok=True)


def flatten(node: dict, f: list, t: list, l: list, r: list, v: list, dl: list) -> int:
    idx = len(f)
    if "leaf_value" in node:
        f.append(-1); t.append(0.0); l.append(-1); r.append(-1)
        v.append(float(node["leaf_value"])); dl.append(0)
        return idx

    f.append(int(node["split_feature"]))
    t.append(float(node["threshold"]))
    l.append(-1); r.append(-1); v.append(0.0)
    dl.append(1 if node.get("default_left", False) else 0)
    left = flatten(node["left_child"], f, t, l, r, v, dl)
    right = flatten(node["right_child"], f, t, l, r, v, dl)
    l[idx] = left
    r[idx] = right
    return idx


def export(booster_path: Path, out_path: Path, knot: int) -> dict:
    booster = lgb.Booster(model_file=str(booster_path))
    dump = booster.dump_model()
    trees = []
    for tree in dump["tree_info"]:
        f, t, l, r, v, dl = [], [], [], [], [], []
        flatten(tree["tree_structure"], f, t, l, r, v, dl)
        trees.append({
            "f": f,
            "t": [round(x, 6) for x in t],
            "l": l, "r": r,
            "v": [round(x, 6) for x in v],
            "dl": dl,
        })

    payload = {
        "knot": knot,
        "features": FEATURES,
        "objective": dump.get("objective", "regression"),
        "average_output": bool(dump.get("average_output", False)),
        "trees": trees,
    }
    out_path.write_text(json.dumps(payload, separators=(",", ":")))
    return payload


def main():
    manifest = {"features": FEATURES, "horizons": HORIZONS, "models": {}}
    for h in HORIZONS:
        for prefix, key in (("global", "aqi"), ("global_pm25", "pm25")):
            src = MODEL_DIR / f"{prefix}_h{h}.txt"
            if not src.exists():
                print(f"  skip {src.name}")
                continue
            payload = export(src, OUT / f"{key}_h{h}.json", h)
            size = (OUT / f"{key}_h{h}.json").stat().st_size / 1e6
            manifest["models"][f"{key}_{h}"] = f"{key}_h{h}.json"
            print(f"  {key} {h:>2}h -> {len(payload['trees'])} trees, {size:.1f} MB")
    (OUT / "features.json").write_text(json.dumps(manifest, indent=2))
    print("wrote", OUT)


if __name__ == "__main__":
    main()
