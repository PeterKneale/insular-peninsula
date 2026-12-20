import json
import math
import re
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

from . import lidar, osm, overture, terrain
from .config import DATA, Area

# Material ids are part of the world format (docs/world-format.md); append, never renumber.
MATERIALS = [
    ("void", "#000000"),
    ("grass", "#6aa84f"),
    ("garden", "#7fb85c"),
    ("forest_floor", "#3f6b36"),
    ("scrub", "#84995a"),
    ("sand", "#e3d39b"),
    ("water", "#3d7cc0"),
    ("wetland", "#5e8f80"),
    ("asphalt", "#4b4b4f"),
    ("paving", "#bdb8ad"),
    ("dirt_path", "#9c7b52"),
    ("gravel", "#a59d8f"),
    ("concrete", "#a0a0a0"),
    ("parking", "#6f6f74"),
    ("pitch", "#4e9c4e"),
    ("building_floor", "#c4a07c"),
    ("rock", "#8a8580"),
    ("rail", "#5a4a3a"),
    ("playground", "#d9a05b"),
    ("cemetery", "#8fae78"),
]
M = {name: i for i, (name, _) in enumerate(MATERIALS)}


def _area_style(t: dict):
    """(priority, material) for an OSM area, or None to skip. Higher priority paints later."""
    if "building" in t:
        return None
    lu, nat, lei, am = t.get("landuse"), t.get("natural"), t.get("leisure"), t.get("amenity")
    if nat == "water" or lu in ("reservoir", "basin") or t.get("waterway") == "riverbank":
        return 60, M["water"]
    if nat == "wetland":
        return 55, M["wetland"]
    if nat in ("beach", "sand") or lu == "beach":
        return 50, M["sand"]
    if am == "parking" or t.get("parking") or t.get("area:highway"):
        return 45, M["parking"] if am == "parking" else M["asphalt"]
    if lei in ("pitch", "track"):
        return 44, M["pitch"]
    if lei == "playground":
        return 44, M["playground"]
    if nat in ("bare_rock", "scree", "cliff"):
        return 40, M["rock"]
    if nat == "wood" or lu == "forest":
        return 30, M["forest_floor"]
    if nat in ("scrub", "heath"):
        return 30, M["scrub"]
    if lu in ("grass", "meadow", "village_green", "recreation_ground") or nat == "grassland" or lei in ("park", "garden", "golf_course", "dog_park"):
        return 25, M["grass"]
    if lu in ("cemetery",) or am == "grave_yard":
        return 25, M["cemetery"]
    if lu in ("commercial", "retail", "industrial", "railway", "construction") or am in ("school", "hospital", "university", "college"):
        return 10, M["concrete"] if lu in ("industrial", "railway", "construction") else M["paving"]
    if lu in ("residential",):
        return 5, M["garden"]
    return None


ROAD_WIDTH_M = {
    "motorway": 14, "trunk": 12, "primary": 11, "secondary": 9, "tertiary": 8,
    "motorway_link": 7, "trunk_link": 7, "primary_link": 7, "secondary_link": 7, "tertiary_link": 7,
    "residential": 7, "unclassified": 6, "living_street": 5, "service": 4, "road": 6,
    "pedestrian": 4, "track": 3, "footway": 2, "path": 1.5, "cycleway": 2, "bridleway": 2, "steps": 2,
}
LANE_M, MEDIAN_M = 3.2, 2.0
FLOWING = {"river", "stream", "canal", "ditch", "drain", "stream_pool", "rapids"}
DUAL_TYPES = {"motorway", "trunk", "primary", "secondary"}
CROSSING_TYPES = {"trunk", "primary", "secondary", "tertiary", "residential", "unclassified", "living_street",
                  "motorway_link", "trunk_link", "primary_link", "secondary_link", "tertiary_link"}


def _lanes(t: dict) -> int | None:
    try:
        return int(t.get("lanes", "").split(";")[0])
    except ValueError:
        return None


def _road_width_m(t: dict) -> float:
    lanes = _lanes(t) if t.get("oneway") in ("yes", "-1") else None
    return _meters(t.get("width")) or (lanes * LANE_M + 0.6 if lanes else ROAD_WIDTH_M[t["highway"]])


def _dual_carriageways(ways, ras, v: float):
    """Pushes paired one-way carriageways apart to fit their lanes and a median; returns moved nodes and medians."""
    cand = []
    for l in ways:
        t = l.tags
        if t.get("oneway") in ("yes", "-1") and t.get("name") and t["highway"] in DUAL_TYPES:
            c = l.coords[::-1] if t["oneway"] == "-1" else l.coords
            cand.append((l, c, np.array(ras.xy(c), float), _road_width_m(t) / v))
    moved, medians = {}, []
    for l, coords, P, w in cand:
        partners = [Q for m, _, Q, _ in cand if m is not l and m.tags["name"] == l.tags["name"]]
        if not partners:
            continue
        half = min(w, (3 * LANE_M + 0.6) / v) / 2 + MEDIAN_M / v / 2
        run = []
        for k, p in enumerate(P):
            t = P[min(k + 1, len(P) - 1)] - P[max(k - 1, 0)]
            t /= np.linalg.norm(t) or 1
            best = None
            for Q in partners:
                for a, b in zip(Q[:-1], Q[1:]):
                    ab = b - a
                    L = float(ab @ ab) or 1.0
                    if (ab / L ** 0.5) @ t > -0.8:
                        continue
                    q = a + ab * min(1.0, max(0.0, float((p - a) @ ab) / L))
                    d = float(np.linalg.norm(p - q))
                    if d < 30 / v and abs(float((q - p) @ t)) <= 0.4 * d + 1e-6 and (best is None or d < best[0]):
                        best = (d, q)
            if best is None or best[0] < 1e-3:
                if len(run) > 1:
                    medians.append((l.tags["name"], run))
                run = []
                continue
            d, q = best
            m = (p + q) / 2
            new_half = max(d / 2, min(half, d / 2 * 1.6))
            moved.setdefault(coords[k], tuple(m + (p - q) / d * new_half))
            gap = (new_half - w / 2) * v * 2
            if t[1] > 0 or (t[1] == 0 and t[0] > 0):
                if gap >= 0.8:
                    run.append((float(m[0]), float(m[1]), gap))
                elif len(run) > 1:
                    medians.append((l.tags["name"], run))
                    run = []
        if len(run) > 1:
            medians.append((l.tags["name"], run))
    return moved, medians


def _median_gaps(medians, crossings, v: float, step: float = 2.0, clear: float = 9.0):
    """Medians sampled every `step` metres, broken wherever another street crosses."""
    out = []
    for name, run in medians:
        segs = [(np.array(a, float), np.array(b, float)) for n, pts in crossings if n != name for a, b in zip(pts[:-1], pts[1:])]
        dense = []
        for (x0, y0, g0), (x1, y1, g1) in zip(run[:-1], run[1:]):
            n = max(1, int(math.hypot(x1 - x0, y1 - y0) * v / step))
            dense += [(x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n, g0 + (g1 - g0) * i / n) for i in range(n)]
        dense.append(run[-1])
        part = []
        for x, y, g in dense:
            p = np.array((x, y))
            hit = any(np.linalg.norm(p - (a + (b - a) * min(1.0, max(0.0, float((p - a) @ (b - a)) / (float((b - a) @ (b - a)) or 1.0))))) * v < clear
                      for a, b in segs if min(a[0], b[0]) - 20 < x < max(a[0], b[0]) + 20 and min(a[1], b[1]) - 20 < y < max(a[1], b[1]) + 20)
            if hit:
                if len(part) > 1:
                    out.append({"name": name, "points": part})
                part = []
            else:
                part.append([round(x, 1), round(y, 1), round(g, 2)])
        if len(part) > 1:
            out.append({"name": name, "points": part})
    return out


PATH_MATERIAL = {"footway": "paving", "pedestrian": "paving", "steps": "paving", "cycleway": "paving",
                 "path": "dirt_path", "bridleway": "dirt_path", "track": "gravel"}
DEFAULT_BUILDING_M = {"house": 6, "detached": 6, "semidetached_house": 6, "residential": 6, "terrace": 7,
                      "bungalow": 4, "garage": 3, "garages": 3, "shed": 3, "carport": 3, "roof": 4,
                      "apartments": 12, "commercial": 8, "retail": 7, "office": 12, "school": 8,
                      "church": 10, "industrial": 8, "warehouse": 8, "hospital": 15}


def _meters(v) -> float | None:
    if v is None:
        return None
    m = re.match(r"\s*([0-9]+(?:\.[0-9]+)?)", str(v))
    return float(m.group(1)) if m else None


def building_height_m(t: dict) -> float:
    h = _meters(t.get("height"))
    if h:
        return h
    levels = _meters(t.get("building:levels"))
    if levels:
        return levels * 3.0 + (1.5 if t.get("roof:shape") not in (None, "flat") else 0.5)
    return DEFAULT_BUILDING_M.get(t.get("building"), 6)


OVERLAP_SKIP = 0.3
ROAD_OVERLAP_SKIP = 0.05


def overture_height_m(b, footprint_m2: float) -> float:
    """Overture height (Microsoft estimates for most), else floors, else a guess from footprint size."""
    if b.height_m and 2.0 <= b.height_m <= 120:
        return b.height_m
    if b.floors:
        return b.floors * 3.0 + 0.5
    return 3.0 if footprint_m2 < 30 else 6.0


class _Raster:
    def __init__(self, area: Area):
        self.area = area
        self.cols, self.rows = area.cols, area.rows

    def xy(self, coords):
        a = np.asarray(coords, dtype=np.float64)
        cols, rows = self.area.to_grid(a[:, 0], a[:, 1])
        return list(zip(cols.tolist(), rows.tolist()))

    def in_view(self, pts) -> bool:
        xs = [p[0] for p in pts]
        ys = [p[1] for p in pts]
        return max(xs) >= 0 and min(xs) < self.cols and max(ys) >= 0 and min(ys) < self.rows

    def mask(self, rings, holes):
        """(box, L-mode mask) for a polygon with holes, cropped to its bounds; None if off-grid."""
        outer = [self.xy(r) for r in rings if len(r) >= 3]
        if not outer or not any(self.in_view(r) for r in outer):
            return None
        xs = [p[0] for r in outer for p in r]
        ys = [p[1] for r in outer for p in r]
        x0, y0 = max(int(math.floor(min(xs))), 0), max(int(math.floor(min(ys))), 0)
        x1, y1 = min(int(math.ceil(max(xs))) + 1, self.cols), min(int(math.ceil(max(ys))) + 1, self.rows)
        if x1 <= x0 or y1 <= y0:
            return None
        m = Image.new("L", (x1 - x0, y1 - y0), 0)
        d = ImageDraw.Draw(m)
        for r in outer:
            d.polygon([(x - x0, y - y0) for x, y in r], fill=255)
        for h in holes:
            if len(h) >= 3:
                d.polygon([(x - x0, y - y0) for x, y in self.xy(h)], fill=0)
        return (x0, y0, x1, y1), m


def _apply_facades(buildings: list[dict]):
    """Fills missing wall colours from `mapkit facades`; photo roofs and heights are not yet reliable."""
    path = DATA / "processed" / "facades.json"
    if not path.exists():
        return
    found = json.loads(path.read_text())
    applied = 0
    for b in buildings:
        key = b.get("osm") or f"ov:{b.get('overture')}"
        f = found.get(key)
        if f and f.get("wall_colour") and not b.get("wall_colour"):
            b["wall_colour"] = f["wall_colour"]
            b["wall_colour_source"] = "photos"
            applied += 1
    print(f"Applied photo wall colours to {applied} buildings")


def build(area: Area) -> Path:
    out = DATA / "world" / area.name
    out.mkdir(parents=True, exist_ok=True)
    feats = osm.parse(osm.fetch(area))
    elev = terrain.elevation_grid(area)
    ras = _Raster(area)
    v = area.voxel_m
    cols, rows = area.cols, area.rows
    print(f"Building {cols} x {rows} world at {v} m per voxel from {len(feats.areas)} areas, "
          f"{len(feats.lines)} lines, {len(feats.points)} points")

    surface = Image.new("L", (cols, rows), M["garden"])

    # Ground areas, low priority first, larger before smaller within a priority.
    styled = []
    for a in feats.areas:
        st = _area_style(a.tags)
        if st:
            lat = np.array([p[0] for p in a.rings[0]]); lon = np.array([p[1] for p in a.rings[0]])
            extent = (lat.max() - lat.min()) * (lon.max() - lon.min()) if len(lat) else 0
            styled.append((st[0], -extent, st[1], a))
    styled.sort(key=lambda s: (s[0], s[1]))
    water_masks = []
    lakes = Image.new("I", (cols, rows), 0)
    for _, _, mat, a in styled:
        mk = ras.mask(a.rings, a.holes)
        if mk:
            surface.paste(mat, mk[0], mk[1])
            if mat == M["water"] and a.tags.get("water") not in FLOWING and a.tags.get("waterway") != "riverbank":
                water_masks.append(mk)
                lakes.paste(len(water_masks), mk[0], mk[1])

    # Sea and anything at sea level in the elevation data.
    sea = elev <= 0.3
    surf = np.array(surface)
    surf[sea] = M["water"]
    surface = Image.fromarray(surf)

    # Roads and paths: minor first so major roads win at junctions; tunnels are skipped.
    draw = ImageDraw.Draw(surface)
    roads_out = []
    ways = [l for l in feats.lines if "highway" in l.tags and l.tags["highway"] in ROAD_WIDTH_M]
    ways.sort(key=lambda l: ROAD_WIDTH_M[l.tags["highway"]])
    moved, medians = _dual_carriageways(ways, ras, v)
    crossing_lines = []
    for l in ways:
        t = l.tags
        if t.get("tunnel") in ("yes", "culvert") or t.get("area") == "yes" or len(l.coords) < 2:
            continue
        coords = l.coords[::-1] if t.get("oneway") == "-1" else l.coords
        pts = [moved.get(c, p) for c, p in zip(coords, ras.xy(coords))]
        if not ras.in_view(pts):
            continue
        hw = t["highway"]
        width = _road_width_m(t)
        mat = M[PATH_MATERIAL.get(hw, "asphalt")]
        if hw in ("path", "footway") and t.get("surface") in ("asphalt", "paved", "concrete", "paving_stones"):
            mat = M["paving"]
        w = max(1, int(round(width / v)))
        draw.line(pts, fill=mat, width=w, joint="curve")
        if w > 2:
            r = w / 2
            for x, y in (pts[0], pts[-1]):
                draw.ellipse((x - r, y - r, x + r, y + r), fill=mat)
        if hw in CROSSING_TYPES:
            crossing_lines.append((t.get("name"), pts))
        roads_out.append({"id": l.osm_id, "type": hw, "name": t.get("name"), "width_m": width,
                          "oneway": t.get("oneway") in ("yes", "-1"), "lanes": _lanes(t),
                          "bridge": t.get("bridge") == "yes", "points": [[round(x, 1), round(y, 1)] for x, y in pts]})
    medians_out = _median_gaps(medians, crossing_lines, v)
    for run in medians_out:
        pts = run["points"]
        draw.line([(x, y) for x, y, _ in pts], fill=M["concrete"], width=max(1, round(sum(g for *_, g in pts) / len(pts) / v)))

    # Buildings: ids layer, then flat roofs at (lowest ground under footprint + height).
    ground = np.round((elev - math.floor(float(elev.min()) - 1)) / v).astype(np.int32)
    base_m = math.floor(float(elev.min()) - 1)
    ids_img = Image.new("I", (cols, rows), 0)
    buildings = []
    for a in feats.areas:
        if "building" not in a.tags or a.tags.get("building") == "no":
            continue
        mk = ras.mask(a.rings, a.holes)
        if not mk:
            continue
        bid = len(buildings) + 1
        ids_img.paste(bid, mk[0], mk[1])
        surface.paste(M["building_floor"], mk[0], mk[1])
        t = a.tags
        buildings.append({
            "id": bid, "source": "osm", "osm": a.osm_id, "type": t.get("building"), "name": t.get("name"),
            "height_m": round(building_height_m(t), 1), "levels": _meters(t.get("building:levels")),
            "roof_shape": t.get("roof:shape"), "roof_colour": t.get("roof:colour"),
            "wall_colour": t.get("building:colour"), "material": t.get("building:material"),
            "footprint": [[[round(x, 1), round(y, 1)] for x, y in ras.xy(r)] for r in a.rings],
        })
    osm_count = len(buildings)

    # Overture fills gaps: skip its copies of OSM, and anything mostly covering an OSM building.
    added = on_roads = 0
    for ob in overture.load(overture.fetch(area)):
        if "OpenStreetMap" in ob.sources:
            continue
        mk = ras.mask(ob.rings, ob.holes)
        if not mk:
            continue
        (x0, y0, x1, y1), m = mk
        inside = np.array(m) > 0
        if not inside.any():
            continue
        taken = np.array(ids_img.crop((x0, y0, x1, y1)), dtype=np.int32) > 0
        if (taken & inside).sum() > OVERLAP_SKIP * inside.sum():
            continue
        on_road = np.array(surface.crop((x0, y0, x1, y1))) == M["asphalt"]
        if (on_road & inside).sum() > ROAD_OVERLAP_SKIP * inside.sum():
            on_roads += 1
            continue
        bid = len(buildings) + 1
        ids_img.paste(bid, mk[0], mk[1])
        surface.paste(M["building_floor"], mk[0], mk[1])
        buildings.append({
            "id": bid, "source": "overture", "overture": ob.gers_id, "type": ob.klass or ob.subtype,
            "name": None, "height_m": round(overture_height_m(ob, inside.sum() * v * v), 1), "levels": ob.floors,
            "roof_shape": ob.roof_shape, "roof_colour": ob.roof_colour, "wall_colour": ob.wall_colour,
            "material": None, "sources": ob.sources,
            "footprint": [[[round(x, 1), round(y, 1)] for x, y in ras.xy(r)] for r in ob.rings],
        })
        added += 1
    print(f"Buildings: {osm_count} from OpenStreetMap, {added} added from Overture, {on_roads} skipped on roads")
    pts = lidar.point_grids(area)
    if pts is not None:
        mapped = np.array(ids_img, dtype=np.int32)
        print(f"LiDAR heights for {lidar.building_heights(buildings, mapped, elev, pts)} of {len(buildings)} buildings")
        clear = Image.new("1", (cols, rows), 0)
        for r in roads_out:
            ImageDraw.Draw(clear).line([tuple(p) for p in r["points"]], fill=1, width=max(2, round(r["width_m"] + 2)))
        found = lidar.infer_buildings(mapped, (np.array(surface) == M["asphalt"]) | np.array(clear, bool), elev, pts, buildings)
        for lb in found:
            bid = len(buildings) + 1
            ring = [tuple(p) for p in lb["footprint"][0]]
            ImageDraw.Draw(ids_img).polygon(ring, fill=bid)
            draw.polygon(ring, fill=M["building_floor"])
            buildings.append({"id": bid, "source": "lidar", "type": "yes", "name": None, "levels": None,
                              "roof_shape": None, "roof_colour": None, "wall_colour": None, "material": None,
                              "height_source": "lidar", **lb})
        print(f"Buildings: {len(found)} added from LiDAR roofs")
    _apply_facades(buildings)
    ids = np.array(ids_img, dtype=np.int32)
    has = ids > 0
    nb = len(buildings) + 1
    base = np.full(nb, np.iinfo(np.int32).max, dtype=np.int64)
    np.minimum.at(base, ids[has], ground[has])
    roof = np.zeros(nb, dtype=np.int64)
    for b in buildings:
        b["base_voxel"] = int(base[b["id"]]) if base[b["id"]] < np.iinfo(np.int32).max else None
        roof[b["id"]] = (base[b["id"]] + max(1, round(b["height_m"] / v))) if b["base_voxel"] is not None else 0
        b["roof_voxel"] = int(roof[b["id"]]) if b["base_voxel"] is not None else None
    structure = np.zeros_like(ground)
    structure[has] = np.clip(roof[ids[has]] - ground[has], 0, 255)

    # Flatten each lake to its median ground (the elevation data has voids) so it reads as a level surface.
    for (x0, y0, x1, y1), mk in water_masks:
        wm = np.array(mk) > 0
        sub = ground[y0:y1, x0:x1]
        if wm.any():
            sub[wm] = np.median(sub[wm])

    surf = np.array(surface, dtype=np.uint8)

    # Point and linear features for the game to place.
    points_out = []
    for p in feats.points:
        t = p.tags
        kind = (("tree" if t.get("natural") == "tree" else None) or
                (f"highway:{t['highway']}" if t.get("highway") in ("street_lamp", "bus_stop", "traffic_signals", "stop", "give_way", "crossing") else None) or
                (f"amenity:{t['amenity']}" if "amenity" in t else None) or
                (f"shop:{t['shop']}" if "shop" in t else None) or
                (f"leisure:{t['leisure']}" if "leisure" in t else None) or
                (f"tourism:{t['tourism']}" if "tourism" in t else None))
        if not kind:
            continue
        (x, y), = ras.xy([(p.lat, p.lon)])
        if 0 <= x < cols and 0 <= y < rows:
            points_out.append({"id": p.osm_id, "kind": kind, "name": t.get("name"), "x": round(x, 1), "y": round(y, 1)})
    barriers_out = []
    for l in feats.lines:
        b = l.tags.get("barrier") or (l.tags.get("natural") if l.tags.get("natural") == "tree_row" else None)
        if b and len(l.coords) >= 2:
            pts = ras.xy(l.coords)
            if ras.in_view(pts):
                barriers_out.append({"id": l.osm_id, "kind": b, "points": [[round(x, 1), round(y, 1)] for x, y in pts]})

    captures_out = []
    cap_file = DATA / "processed" / "captures.geojson"
    if cap_file.exists():
        for f in json.loads(cap_file.read_text())["features"]:
            lon, lat = f["geometry"]["coordinates"]
            (x, y), = ras.xy([(lat, lon)])
            if 0 <= x < cols and 0 <= y < rows:
                pr = f["properties"]
                captures_out.append({"file": pr["file"], "x": round(x, 2), "y": round(y, 2),
                                     "heading_deg": pr["heading_deg"], "pitch_deg": pr["pitch_deg"],
                                     "accuracy_m": pr["accuracy_m"], "time": pr["time"]})

    Image.fromarray(ground.astype(np.uint16)).save(out / "terrain.png")
    Image.fromarray(surf).save(out / "surface.png")
    Image.fromarray(structure.astype(np.uint8)).save(out / "structures.png")
    Image.fromarray(ids.astype(np.uint16)).save(out / "building_ids.png")
    lake_ids = np.array(lakes, dtype=np.int32)
    lake_ids[surf != M["water"]] = 0
    Image.fromarray(lake_ids.astype(np.uint16)).save(out / "lake_ids.png")
    for name, obj in (("buildings", buildings), ("roads", roads_out), ("features", points_out),
                      ("barriers", barriers_out), ("captures", captures_out), ("medians", medians_out)):
        (out / f"{name}.json").write_text(json.dumps(obj, separators=(",", ":")))

    s, w, n, e = area.bbox()
    manifest = {
        "format": "mapkit-world", "version": 1, "name": area.name,
        "generated": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "origin": {"lat": area.center_lat, "lon": area.center_lon, "note": "radius_m east and south of the north-west corner"},
        "bounds": {"south": s, "west": w, "north": n, "east": e},
        "voxel_size_m": v, "size": {"cols": cols, "rows": rows},
        "axes": "col = east (+x), row = south (+z); row 0 is the north edge",
        "elevation_base_m": base_m, "max_height_voxels": int((ground + structure).max()),
        "layers": {
            "terrain": {"file": "terrain.png", "type": "uint16", "meaning": "ground surface height in voxels above elevation_base_m"},
            "surface": {"file": "surface.png", "type": "uint8", "meaning": "material id of the top ground voxel"},
            "structures": {"file": "structures.png", "type": "uint8", "meaning": "building voxels stacked on top of the ground"},
            "building_ids": {"file": "building_ids.png", "type": "uint16", "meaning": "index into buildings.json, 0 = none"},
        },
        "objects": {k: f"{k}.json" for k in ("buildings", "roads", "features", "barriers", "captures")},
        "materials": [{"id": i, "name": nm, "color": c} for i, (nm, c) in enumerate(MATERIALS)],
        "counts": {"buildings": len(buildings), "roads": len(roads_out), "features": len(points_out),
                   "barriers": len(barriers_out), "captures": len(captures_out)},
        "attribution": ["Map data © OpenStreetMap contributors, ODbL 1.0",
                        "Elevation: AWS Terrain Tiles (Mapzen terrarium); see their source attribution",
                        "Elevation: LiDAR DEM in data/elevation (Geoscience Australia / NSW Spatial Services, CC BY 4.0) where present"],
    }
    (out / "world.json").write_text(json.dumps(manifest, indent=2))
    print(f"Wrote {out.relative_to(DATA.parent)}: {len(buildings)} buildings, {len(roads_out)} roads, "
          f"{len(points_out)} features, {len(captures_out)} photos")
    return out
