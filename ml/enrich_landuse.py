"""Compute per-area land-use / traffic proxies from OpenStreetMap + WorldPop.

For every area in config/cities.yaml we download OSM data around the area
centroid (main OSM API, no key required). Dense neighbourhoods exceed the
50 000-node limit of a single request, so the area is adaptively subdivided
into quarters until every tile is accepted. Tiles are cached, so re-runs are
free and fast.

Derived per area:
  road_density           km of major road per km^2
  traffic_index          road length weighted by road class (motorway=4 .. tertiary=1)
  industrial_distance_km distance from the centroid to the nearest industrial polygon
  industrial_share_pct   share of the area covered by industrial land use
  green_cover_pct        share of the area covered by parks / woods / grass
  population_density     people per km^2 (WorldPop 2020, 1 km aggregated)

Output: config/area_features.yaml
"""
from __future__ import annotations

import argparse
import gzip
import math
import time
import xml.etree.ElementTree as ET
from pathlib import Path

import numpy as np
import rasterio
import requests
import yaml
from shapely.geometry import Polygon

from common import CONFIG_DIR, RAW_DIR, load_config

OSM_API = "https://api.openstreetmap.org/api/0.6/map"
OSM_CACHE = RAW_DIR / "osm"
OSM_CACHE.mkdir(parents=True, exist_ok=True)
WORLDPOP = RAW_DIR / "worldpop_ind_1km.tif"
HALF = 0.025  # start with a ~5.5 km box, subdivide when too dense
MAX_DEPTH = 3

ROAD_WEIGHT = {
    "motorway": 4.0, "trunk": 3.5, "primary": 3.0,
    "secondary": 2.0, "tertiary": 1.0,
}
GREEN_LEISURE = {"park", "garden", "nature_reserve", "pitch"}
GREEN_LANDUSE = {"forest", "grass", "meadow", "recreation_ground", "village_green"}
GREEN_NATURAL = {"wood", "scrub", "heath"}


def tile_key(lat: float, lon: float, half: float) -> str:
    return f"{lat:.4f}_{lon:.4f}_{half:.5f}"


def fetch_tile(lat: float, lon: float, half: float) -> bytes | None:
    """Return XML bytes, or None when the tile is too dense (caller splits)."""
    path = OSM_CACHE / f"{tile_key(lat, lon, half)}.xml.gz"
    if path.exists():
        with gzip.open(path, "rb") as fh:
            return fh.read()
    bbox = f"{lon - half:.5f},{lat - half:.5f},{lon + half:.5f},{lat + half:.5f}"
    for attempt in range(3):
        r = requests.get(OSM_API, params={"bbox": bbox}, timeout=120,
                         headers={"User-Agent": "AirSense/1.0 (air-quality research; contact data@airsense.app)"})
        if r.status_code == 200:
            with gzip.open(path, "wb") as fh:
                fh.write(r.content)
            time.sleep(0.8)
            return r.content
        if r.status_code == 400 and "too many nodes" in r.text:
            time.sleep(0.3)
            return None
        time.sleep(4 * (attempt + 1))
    raise RuntimeError(f"OSM tile {tile_key(lat, lon, half)} failed: HTTP {r.status_code}")


def collect_tiles(lat: float, lon: float, half: float, depth: int = 0):
    """Return list of (lat, lon, half, xml) accepted tiles covering the box."""
    xml = fetch_tile(lat, lon, half)
    if xml is not None:
        return [(lat, lon, half, xml)]
    if depth >= MAX_DEPTH:
        print(f"    ! tile at {lat:.3f},{lon:.3f} still too dense - skipped")
        return []
    out = []
    q = half / 2
    for dla in (-q, q):
        for dlo in (-q, q):
            out += collect_tiles(lat + dla, lon + dlo, q, depth + 1)
    return out


def parse_tile(xml: bytes, lat_c: float, lon_c: float):
    root = ET.fromstring(xml)
    nodes: dict[str, tuple[float, float]] = {}
    for n in root.findall("node"):
        nodes[n.get("id")] = (float(n.get("lat")), float(n.get("lon")))

    roads_km = roads_weighted = 0.0
    green_area = 0.0
    industrial_polys = []
    my, mx = 110_570.0, 111_320.0 * math.cos(math.radians(lat_c))

    for w in root.findall("way"):
        tags = {t.get("k"): t.get("v") for t in w.findall("tag")}
        refs = [nd.get("ref") for nd in w.findall("nd")]
        coords = [nodes[r] for r in refs if r in nodes]
        if len(coords) < 2:
            continue

        highway = tags.get("highway")
        if highway in ROAD_WEIGHT:
            length = 0.0
            for (la1, lo1), (la2, lo2) in zip(coords, coords[1:]):
                dx = (lo2 - lo1) * 111.32 * math.cos(math.radians((la1 + la2) / 2))
                dy = (la2 - la1) * 110.57
                length += math.hypot(dx, dy)
            roads_km += length
            roads_weighted += length * ROAD_WEIGHT[highway]

        is_green = (tags.get("leisure") in GREEN_LEISURE
                    or tags.get("landuse") in GREEN_LANDUSE
                    or tags.get("natural") in GREEN_NATURAL)
        if is_green and len(coords) >= 4:
            poly = Polygon([(lo, la) for la, lo in coords])
            if poly.is_valid:
                green_area += poly.area * mx * my

        if tags.get("landuse") in {"industrial", "quarry"} and len(coords) >= 4:
            poly = Polygon([(lo, la) for la, lo in coords])
            if poly.is_valid and poly.area > 0:
                industrial_polys.append(poly)

    return {"roads_km": roads_km, "roads_weighted": roads_weighted,
            "green_area_m2": green_area, "industrial_polys": industrial_polys}


def haversine_km(lat1, lon1, lat2, lon2):
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def population_density(lat: float, lon: float, half=HALF) -> float | None:
    if not WORLDPOP.exists():
        return None
    with rasterio.open(WORLDPOP) as src:
        row, col = src.index(lon, lat)
        win = int(half / abs(src.res[0]))
        block = src.read(1, window=((max(row - win, 0), min(row + win, src.height)),
                                    (max(col - win, 0), min(col + win, src.width))))
    # WorldPop tiles use a large negative nodata value for water/outside-India
    # pixels; drop it (and any negative population) before averaging.
    nod = src.nodata
    block = block[np.isfinite(block)]
    if nod is not None:
        block = block[block != nod]
    block = block[block >= 0]
    return float(np.mean(block)) if block.size else 0.0


def main():
    ap = argparse.ArgumentParser(description="OSM + WorldPop features per area")
    ap.add_argument("--cities", default="", help="comma separated city ids (default: all)")
    args = ap.parse_args()

    cfg = load_config()
    wanted = [c for c in args.cities.split(",") if c]
    out = {}

    for city in cfg["cities"]:
        if wanted and city["id"] not in wanted:
            continue
        for area in city["areas"]:
            lat, lon = area["lat"], area["lon"]
            print(f"OSM {city['id']}/{area['name']} ...", flush=True)
            tiles = collect_tiles(lat, lon, HALF)
            if not tiles:
                continue

            roads_km = weighted = green = 0.0
            ind_polys = []
            area_km2 = 0.0
            for (tlat, tlon, half, xml) in tiles:
                st = parse_tile(xml, tlat, tlon)
                # tile area shrinks with latitude; use the tile centre
                a = (2 * half * 111.32 * math.cos(math.radians(tlat))) * (2 * half * 110.57)
                area_km2 += a
                roads_km += st["roads_km"]
                weighted += st["roads_weighted"]
                green += st["green_area_m2"] / 1e6
                ind_polys += st["industrial_polys"]

            ind_dist, ind_share = 15.0, 0.0
            for poly in ind_polys:
                c = poly.centroid
                ind_dist = min(ind_dist, haversine_km(lat, lon, c.y, c.x))
                my, mx = 110_570.0, 111_320.0 * math.cos(math.radians(lat))
                ind_share += min(poly.area * mx * my / 1e6, area_km2)

            out.setdefault(city["id"], {})[area["name"]] = {
                "road_density": round(roads_km / area_km2, 2),
                "traffic_index": round(weighted / area_km2, 2),
                "industrial_distance_km": round(ind_dist, 2),
                "industrial_share_pct": round(min(ind_share / area_km2 * 100, 100), 1),
                "green_cover_pct": round(min(green / area_km2 * 100, 100), 1),
                "population_density": population_density(lat, lon),
                "source": "OpenStreetMap + WorldPop 2020",
                "osm_tiles": len(tiles),
                "osm_area_km2": round(area_km2, 1),
            }
            print(f"    tiles={len(tiles)} roads={roads_km:.0f}km green={green:.1f}km2 "
                  f"ind_dist={ind_dist:.1f}km", flush=True)

    path = CONFIG_DIR / "area_features.yaml"
    # Merge with the existing file so a single-city run does not wipe others.
    if path.exists():
        existing = yaml.safe_load(path.read_text()) or {}
        for city_id, areas in out.items():
            existing[city_id] = {**existing.get(city_id, {}), **areas}
        out = existing
    with open(path, "w") as fh:
        yaml.safe_dump(out, fh, sort_keys=False)
    print("wrote", path)


if __name__ == "__main__":
    main()
