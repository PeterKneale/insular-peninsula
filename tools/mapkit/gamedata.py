"""Smooth, engine-neutral scene data for games: heights, ground texture, buildings, trees, collision and the drive path."""
import hashlib
import json
import math
import random
import tomllib
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

from . import lidar, terrain
from .config import DATA, ROOT, Area, local_settings

TEX_PX_PER_M = 4
EXTEND_M = 2000  # map reaches this far past the drive in every direction, within the world
DETAIL_M = 350  # full detail (sharp ground, signs, kerbs, dense trees) this close to a race route
TILE_M = 500
FAR_PX_PER_M = 1.5
FAR_TREE_KEEP = 0.4
HEIGHT_STEP = 2
MINIMAP_PX_PER_M = 0.5
ROOF_COLOURS = ["#b5543c", "#8e3b2f", "#4a4f57", "#3b3b3b", "#9aa0a6", "#6b5a4e", "#a5674f"]
WALL_COLOURS = ["#e8dcc0", "#f0eee8", "#d8bf8a", "#b0623f", "#c9b8a0", "#b8b8b0", "#9c5a3c"]
# Trees per square metre by ground material.
TREE_DENSITY = {"forest_floor": 1 / 35, "scrub": 1 / 90, "grass": 1 / 400, "garden": 1 / 160, "cemetery": 1 / 300}
TREE_CLEARANCE_M = 3
MARKED_ROADS = {"primary", "secondary", "tertiary", "residential", "unclassified", "trunk"}
CRISP_ROADS = MARKED_ROADS | {"service", "living_street"}
VERGE_M = 1.6  # grass between kerb and footpath
FOOTPATH_M = 1.3
FENCE = 5  # solid cell value for fence panels cars can smash
SHOP_TYPES = {"school", "commercial", "retail", "industrial", "warehouse", "office", "apartments", "kindergarten", "church", "hospital", "supermarket"}
BAY_M = 3.5  # window bay width on a wall, matching the game's facade shader
FRONT_FENCE_SHARE = 0.35


def _pick(seed: str, options: list[str]) -> str:
    return options[int(hashlib.md5(seed.encode()).hexdigest(), 16) % len(options)]


def _box_blur(a: np.ndarray, r: int) -> np.ndarray:
    for axis in (0, 1):
        pad = [(0, 0), (0, 0)]
        pad[axis] = (r + 1, r)
        c = np.cumsum(np.pad(a, pad, mode="edge"), axis=axis)
        hi = np.take(c, np.arange(2 * r + 1, c.shape[axis]), axis=axis)
        lo = np.take(c, np.arange(0, c.shape[axis] - 2 * r - 1), axis=axis)
        a = (hi - lo) / (2 * r + 1)
    return a


def _bridge_decks(elev: np.ndarray, roads: list, c0: int, r0: int, grade: float = 0.12):
    """LiDAR ground has no bridges: lay a straight deck on each; overpasses get a mound so the road below humps over."""
    H, W = elev.shape
    ground = elev.copy()
    drive = [r for r in roads if not r.get("bridge") and r["type"] in TRACK_ROADS]
    for r in roads:
        if not r.get("bridge"):
            continue
        p = np.array(r["points"], float) - (c0, r0)
        seg = np.r_[0, np.cumsum(np.hypot(*np.diff(p, axis=0).T))]
        if seg[-1] < 2:
            continue
        s = np.arange(0, seg[-1] + 0.25, 0.5)
        x, y = np.interp(s, seg, p[:, 0]), np.interp(s, seg, p[:, 1])
        ends = [ground[int(np.clip(y[i], 0, H - 1)), int(np.clip(x[i], 0, W - 1))] for i in (0, -1)]
        deck = np.interp(s, [0, seg[-1]], ends)
        over = any(q.get("name") != r.get("name") and _crosses(p, np.array(q["points"]) - (c0, r0)) for q in drive)
        if over and r["type"] not in TRACK_ROADS:
            continue
        under = ground[np.clip(y.astype(int), 0, H - 1), np.clip(x.astype(int), 0, W - 1)]
        half = r.get("width_m", 4) / 2 + 0.7
        fade = min(60.0, max(25.0, float((deck - under).max()) / grade)) if over else 6.0
        reach = half + fade
        for dy in np.arange(-reach, reach + 0.5, 0.5):
            for dx in np.arange(-reach, reach + 0.5, 0.5):
                dist = math.hypot(dx, dy)
                if dist > reach:
                    continue
                w = 1.0 if dist <= half else 0.5 + 0.5 * math.cos(math.pi * (dist - half) / fade)
                ix, iy = (x + dx).astype(int), (y + dy).astype(int)
                ok = (ix >= 0) & (iy >= 0) & (ix < W) & (iy < H)
                ix, iy = ix[ok], iy[ok]
                np.maximum.at(elev, (iy, ix), w * deck[ok] + (1 - w) * ground[iy, ix])


def _crosses(a: np.ndarray, b: np.ndarray) -> bool:
    for p1, p2 in zip(a, a[1:]):
        for q1, q2 in zip(b, b[1:]):
            d = (p2[0] - p1[0]) * (q2[1] - q1[1]) - (p2[1] - p1[1]) * (q2[0] - q1[0])
            if d:
                t = ((q1[0] - p1[0]) * (q2[1] - q1[1]) - (q1[1] - p1[1]) * (q2[0] - q1[0])) / d
                u = ((q1[0] - p1[0]) * (p2[1] - p1[1]) - (q1[1] - p1[1]) * (p2[0] - p1[0])) / d
                if 0 < t < 1 and 0 < u < 1:
                    return True
    return False


def _dilate(mask: np.ndarray, r: int) -> np.ndarray:
    out = mask.copy()
    for dy in range(-r, r + 1):
        for dx in range(-r, r + 1):
            if dx * dx + dy * dy <= r * r:
                out |= np.roll(np.roll(mask, dy, 0), dx, 1)
    return out


def _drive_session(caps: list[dict]) -> list[dict]:
    by = {}
    for c in caps:
        by.setdefault(c["file"].split("/")[1], []).append(c)
    return max(by.values(), key=len) if by else []


_AREA_NAME = [""]
_CTX: dict = {}


def _landmarks() -> dict:
    """landmarks.toml plus, except in a public export, the private landmarks.local.toml (its lists are appended)."""
    out = tomllib.loads((ROOT / "landmarks.toml").read_text()) if (ROOT / "landmarks.toml").exists() else {}
    local = ROOT / "landmarks.local.toml"
    if local.exists() and not _CTX.get("public"):
        for k, v in tomllib.loads(local.read_text()).items():
            out[k] = out.get(k, []) + v if isinstance(v, list) else v
    return out


def export(area: Area, public: bool = False) -> Path:
    _AREA_NAME[0] = area.name
    _CTX.update(public=public, area=area)
    world = DATA / "world" / area.name
    out = DATA / "gamedata" / (area.name + ("_public" if public else ""))
    out.mkdir(parents=True, exist_ok=True)
    man = json.loads((world / "world.json").read_text())
    names = [m["name"] for m in man["materials"]]
    M = {n: i for i, n in enumerate(names)}
    surf_all = np.asarray(Image.open(world / "surface.png"))
    ids_all = np.asarray(Image.open(world / "building_ids.png"))
    drive = sorted(_drive_session(json.loads((world / "captures.json").read_text())), key=lambda c: c["time"])
    if not drive:
        raise SystemExit("No drive photos in the world: run `mapkit pull` then `mapkit all`")

    xs, ys = [c["x"] for c in drive], [c["y"] for c in drive]
    c0, r0 = max(int(min(xs) - EXTEND_M), 0), max(int(min(ys) - EXTEND_M), 0)
    c1, r1 = area.cols, min(int(max(ys) + EXTEND_M), area.rows)
    if public:
        # Uneven private trims, so the map's edges and centre don't give away where the drive starts.
        trim = local_settings().get("public_trim")
        if not trim:
            raise SystemExit("Set public_trim = [w, n, e, s] in area.local.toml")
        tw, tn, te, ts = trim
        c0, r0, c1, r1 = c0 + tw, r0 + tn, c1 - te, r1 - ts
    W, H = c1 - c0, r1 - r0

    full_elev = terrain.elevation_grid(area)
    elev = full_elev[r0:r1, c0:c1].astype(np.float64)
    lakes = _lake_levels(world, elev, r0, r1, c0, c1)
    elev = _box_blur(elev, 3)
    for mask, level in lakes:
        elev[mask] = level
    _bridge_decks(elev, json.loads((world / "roads.json").read_text()), c0, r0)
    base_m = float(elev.min())
    height = (elev - base_m).astype("<f4")
    surf = surf_all[r0:r1, c0:c1].copy()
    _fill_beaches(surf, M)
    all_roads = json.loads((world / "roads.json").read_text())
    tracks = [] if public else [{"name": "Race to School and Back", "home": True, "path": [[round(c["x"] - c0, 2), round(c["y"] - r0, 2)] for c in drive]}]
    tracks += _tracks(area, all_roads, c0, r0, W, H)
    routes = [(t["path"], DETAIL_M) for t in tracks] + _detail_ways(area, c0, r0)
    detail = _detail_grid(routes, W, H)
    ids = ids_all[r0:r1, c0:c1]
    solid = (ids > 0).astype(np.uint8)

    # Buildings in the crop, as outlines in local metres.
    buildings = []
    for b in json.loads((world / "buildings.json").read_text()):
        rings = [[(x - c0, y - r0) for x, y in ring] for ring in b["footprint"]]
        if not any(0 <= x < W and 0 <= y < H for ring in rings for x, y in ring):
            continue
        ring = rings[0][:-1] if len(rings[0]) > 1 and rings[0][0] == rings[0][-1] else rings[0]
        if _signed_area(ring) < 0:
            ring = ring[::-1]
        lo, hi = _ground_range(height, ring)
        key = b.get("osm") or b.get("overture") or f"lidar{b['id']}"
        roof = max(b["roof_m"] - base_m, hi + 2.2) if "roof_m" in b else hi + max(b["height_m"], 2.5)
        buildings.append({
            "ring": [[round(x, 2), round(y, 2)] for x, y in ring],
            "base": round(lo - 0.3, 2),
            "groundHigh": round(hi, 2),
            "roof": round(roof, 2),
            **({"eave": round(min(roof, max(b["eave_m"] - base_m, hi + 2.2)), 2)} if "eave_m" in b else {}),
            "wall": (b.get("wall_colour") if not (public and b.get("wall_colour_source") == "photos") else None) or _pick("w" + key, WALL_COLOURS),
            "roofColour": b.get("roof_colour") or _pick("r" + key, ROOF_COLOURS),
            "type": b.get("type"),
            "roofShape": b.get("roof_shape"),
            "_key": key,
        })

    local = [dict(r, points=[(x - c0, y - r0) for x, y in r["points"]]) for r in all_roads if r["type"] in CRISP_ROADS]
    footpaths, kerbs = _footpaths_and_kerbs(local, surf, ids, M)
    for line in footpaths:
        for x, y in _densify(line, 0.5):
            for dy in (-1, 0, 1):
                for dx in (-1, 0, 1):
                    cx, cy = int(x + dx * 0.5), int(y + dy * 0.5)
                    if 0 <= cx < W and 0 <= cy < H and surf[cy, cx] != M["asphalt"] and ids[cy, cx] == 0:
                        surf[cy, cx] = M["paving"]

    plots = _frontages(buildings, surf, ids, M)
    for b in buildings:
        b.pop("_key")

    # Trees: scattered by ground type, clear of roads, buildings and water.
    hard = np.isin(surf, [M[n] for n in ("asphalt", "paving", "parking", "concrete", "water", "building_floor",
                                         "pitch", "playground", "sand", "rail", "dirt_path", "gravel")])
    blocked = _dilate(hard | (ids > 0), TREE_CLEARANCE_M)
    rng = random.Random(1)
    nprng = np.random.default_rng(1)
    trees = []
    # Real tree tops from the LiDAR canopy where it was flown; the scatter below only fills the rest.
    pts = lidar.point_grids(area)
    covered = np.zeros_like(blocked) if pts is None else pts["covered"][r0:r1, c0:c1]
    if pts is not None:
        no_trunk = _dilate(np.isin(surf, [M[n] for n in ("asphalt", "water", "building_floor", "pitch", "rail", "dirt_path", "playground", "gravel", "sand", "concrete")]) | (ids > 0), 1)
        found = lidar.find_trees(pts, full_elev)
        found[:, 0] -= c0
        found[:, 1] -= r0
        cx, cy = found[:, 0].astype(int), found[:, 1].astype(int)
        inside = (cx >= 0) & (cy >= 0) & (cx < W) & (cy < H)
        found, cx, cy = found[inside], cx[inside], cy[inside]
        ok = ~no_trunk[cy, cx] & (nprng.random(len(found)) < np.where(detail.at_cells(cx, cy), 1.0, FAR_TREE_KEEP))
        trees += [[round(float(x), 2), round(float(y), 2), round(float(r), 2), round(float(h), 1)] for x, y, r, h in found[ok]]
        print(f"LiDAR trees: {int(ok.sum())} of {len(found)} tree tops")
    blocked |= covered
    for name, dens in TREE_DENSITY.items():
        cand = np.argwhere((surf == M[name]) & ~blocked)
        if len(cand) == 0:
            continue
        keep = np.where(detail.at_cells(cand[:, 1], cand[:, 0]), 1.0, FAR_TREE_KEEP)
        pick = cand[nprng.random(len(cand)) < dens * keep]
        for r, c in pick:
            x, y = c + min(rng.random(), 0.99), r + min(rng.random(), 0.99)
            big = name == "forest_floor"
            trees.append([round(x, 2), round(y, 2), round(rng.uniform(1.8, 3.6 if big else 3.0), 2),
                          round(rng.uniform(7, 15 if big else 10), 1)])
    for x, y, _, _ in trees:
        if solid[int(y), int(x)] == 0:
            solid[int(y), int(x)] = 2

    # Ground texture in tiles: sharp near the routes, coarser further out; plus a small overview for the minimap.
    pal = np.array([[int(m["color"][i:i + 2], 16) for i in (1, 3, 5)] for m in man["materials"]], dtype=np.float32)
    pal[M["building_floor"]] = pal[M["paving"]]
    marked = []
    for r in all_roads:
        if r["type"] not in MARKED_ROADS or r.get("width_m", 0) < 6:
            continue
        pts = [(x - c0, y - r0) for x, y in r["points"]]
        n = r.get("lanes") or 0
        if r.get("oneway") and n >= 2:
            marked += [run for k in range(1, n) for run in _offset_runs(pts, (k - n / 2) * r["width_m"] / n, lambda x, y: True, min_len=2)]
        elif not r.get("oneway"):
            marked.append(pts)
    tiles = _ground_tiles(out, surf, pal, M, footpaths, local, marked, detail, nprng)
    _minimap(out, surf, pal, M, local)


    hgrid = np.ascontiguousarray(height[::HEIGHT_STEP, ::HEIGHT_STEP])
    (out / "height.bin").write_bytes(hgrid.tobytes())
    (out / "ground.jpg").unlink(missing_ok=True)
    (out / "surface.bin").write_bytes(np.ascontiguousarray(surf, dtype=np.uint8).tobytes())
    path = tracks[0]["path"]
    roads = _named_roads(json.loads((world / "roads.json").read_text()), c0, r0, W, H)
    medians = []
    for m in json.loads((world / "medians.json").read_text()):
        pts = [[round(x - c0, 2), round(y - r0, 2), g] for x, y, g in m["points"]]
        if not any(0 <= x < W and 0 <= y < H for x, y, _ in pts):
            continue
        medians.append(pts)
        for x, y, g in pts:
            r = g / 2 + 0.2
            for cy in range(int(y - r), int(y + r) + 1):
                for cx in range(int(x - r), int(x + r) + 1):
                    if 0 <= cx < W and 0 <= cy < H and (cx + 0.5 - x) ** 2 + (cy + 0.5 - y) ** 2 <= r * r and solid[cy, cx] == 0:
                        solid[cy, cx] = 4
    signs = [s for s in _junction_signs(roads, surf, solid, M) if detail.at(s["x"], s["z"])] + _landmark_signs(roads, height, surf, M, c0, r0)
    for sg in signs:
        if "width" in sg:
            f = sg["facing"]
            fx, fz, rx, rz = math.sin(f), -math.cos(f), math.cos(f), math.sin(f)
            for a in np.arange(-sg["width"] / 2, sg["width"] / 2, 0.5):
                for d in np.arange(-sg["depth"] / 2, sg["depth"] / 2, 0.5):
                    cx, cy = int(sg["x"] + rx * a - fx * d), int(sg["z"] + rz * a - fz * d)
                    if 0 <= cx < W and 0 <= cy < H:
                        solid[cy, cx] = 1
            continue
        x, y = int(sg["x"]), int(sg["z"])
        if 0 <= x < W and 0 <= y < H and solid[y, x] == 0 and surf[y, x] != M["asphalt"]:
            solid[y, x] = 3
    fences = _fences(area, c0, r0, signs, surf, solid, ids, M)
    playgrounds = _playgrounds(area, c0, r0, surf, solid, M)
    dam_walls = _dam_walls(area, c0, r0, height, surf, solid, M)
    fences += [pg["fence"] for pg in playgrounds if pg.get("fence")]
    fences += _osm_fences(world, c0, r0, surf, solid, ids, M)
    fences += _front_fences(plots, surf, solid, ids, M)
    props = _props(json.loads((world / "features.json").read_text()), c0, r0, surf, solid, M)
    props += [p["letterbox"] for p in plots if p.get("letterbox")]
    signs += _shop_signs(world, roads, c0, r0, W, H)
    signs += _osm_shops(area, world, roads, c0, r0, W, H, signs)
    signs += _entry_signs(area, roads, c0, r0, surf, M)
    for sg in _park_road_signs(area, c0, r0, props, surf, M):
        signs.append(sg)
        x, y = int(sg["x"]), int(sg["z"])
        if 0 <= x < W and 0 <= y < H and solid[y, x] == 0:
            solid[y, x] = 3
    scene = {
        "format": "mapkit-gamedata", "version": 1, "name": area.name,
        "width": W, "depth": H, "cell_m": 1.0, "texture_px_per_m": TEX_PX_PER_M,
        "height_step": HEIGHT_STEP, "height_size": [hgrid.shape[1], hgrid.shape[0]],
        "tiles": tiles, "minimap": {"file": "minimap.jpg", "px_per_m": MINIMAP_PX_PER_M}, "detail_box": detail.box,
        "axes": "x = east, z = south (metres from the north-west corner); height.bin is metres above base_m",
        "base_m": round(base_m, 2), **({} if public else {"offset_in_world": [c0, r0]}),
        "materials": names, "buildings": buildings, "trees": trees,
        "drive_path": path, "tracks": tracks, **({} if public else {"home": path[0]}), "roads": roads, "footpaths": [[[round(x, 2), round(y, 2)] for x, y in f] for f in footpaths if any(detail.at(x, y) for x, y in f[::5])],
        "kerbs": [[[round(x, 2), round(y, 2)] for x, y in k] for k in kerbs if any(detail.at(x, y) for x, y in k[::5])],
        "bus_stops": [[round(f["x"] - c0, 2), round(f["y"] - r0, 2)] for f in json.loads((world / "features.json").read_text())
                      if f["kind"] == "highway:bus_stop" and 0 <= f["x"] - c0 < W and 0 <= f["y"] - r0 < H], "signs": signs, "fences": fences, "medians": medians, "dam_walls": dam_walls, "lilies": _lilies(dam_walls, surf, M), "bus_lines": _bus_lines(area, c0, r0, W, H), "playgrounds": [{k: v for k, v in pg.items() if k != "fence"} for pg in playgrounds], "props": props, "critters": _critters(area, c0, r0, surf, solid, M), "surf": _surf(surf, M),
        "files": {"height": "height.bin (float32, every height_step metres)", "surface": "surface.bin (uint8 material)",
                  "solid": "solid.bin (uint8: 1 building, 2 tree, 3 sign post or fence, 4 road median)", "ground": "tiles/*.jpg (see tiles)"},
        "attribution": man["attribution"] + ["Buildings: Overture Maps Foundation (ODbL)"],
    }
    (out / "solid.bin").write_bytes(np.ascontiguousarray(solid).tobytes())
    (out / "scene.json").write_text(json.dumps(scene, separators=(",", ":")))
    print(f"Game data: {W} x {H} m, {len(buildings)} buildings, {len(trees)} trees, {len(roads)} named roads, "
          f"{len(signs)} signs, {len(tiles['list'])} ground tiles, {len(path)} path points -> {out}")
    return out


class _Detail:
    """Coarse mask of where the map is within DETAIL_M of a race route."""

    def __init__(self, mask: np.ndarray, cell: int):
        self.mask, self.cell = mask, cell
        ys, xs = np.nonzero(mask)
        self.box = [int(xs.min() * cell), int(ys.min() * cell), int((xs.max() + 1) * cell), int((ys.max() + 1) * cell)] if len(xs) else None

    def at(self, x, y) -> bool:
        h, w = self.mask.shape
        return bool(self.mask[min(max(int(y) // self.cell, 0), h - 1), min(max(int(x) // self.cell, 0), w - 1)])

    def at_cells(self, xs, ys):
        h, w = self.mask.shape
        return self.mask[np.clip(ys // self.cell, 0, h - 1), np.clip(xs // self.cell, 0, w - 1)]

    def overlaps(self, x0, y0, x1, y1) -> bool:
        h, w = self.mask.shape
        return bool(self.mask[max(y0 // self.cell, 0):min(y1 // self.cell + 1, h), max(x0 // self.cell, 0):min(x1 // self.cell + 1, w)].any())


PROP_KINDS = {"amenity:bbq": "bbq", "leisure:picnic_table": "picnic_table", "amenity:shelter": "shelter"}


def _props(features: list[dict], c0: int, r0: int, surf, solid, M) -> list[dict]:
    """Park furniture from OSM points; barbecues and tables are solid, shelters only at their posts."""
    H, W = surf.shape
    out = []
    for f in features:
        kind = PROP_KINDS.get(f["kind"])
        x, z = f["x"] - c0, f["y"] - r0
        if not kind or not (0 <= x < W and 0 <= z < H) or surf[int(z), int(x)] == M["asphalt"]:
            continue
        yaw = int(hashlib.md5(f"{kind}{x:.1f}{z:.1f}".encode()).hexdigest(), 16) % 360
        out.append({"kind": kind, "x": round(x, 2), "z": round(z, 2), "yaw": round(math.radians(yaw), 3)})
        if kind != "shelter" and solid[int(z), int(x)] == 0:
            solid[int(z), int(x)] = 3
    return out


def _lake_levels(world: Path, elev, r0: int, r1: int, c0: int, c1: int) -> list:
    """Sets each lake to its median elevation in place (the data has voids and noise); returns (mask, level) pairs."""
    path = world / "lake_ids.png"
    if not path.exists():
        return []
    ids = np.asarray(Image.open(path))[r0:r1, c0:c1]
    out = []
    for lake in np.unique(ids[ids > 0]):
        mask = ids == lake
        level = float(np.median(elev[mask]))
        elev[mask] = level
        out.append((mask, level))
    return out


def _bus_lines(area: Area, c0: int, r0: int, W: int, H: int, refs=("B1",)) -> list[dict]:
    """Stops of the named OSM bus routes (both directions) that fall on the map."""
    els = json.loads((DATA / "osm" / f"{area.name}.json").read_text())["elements"]
    nodes = {e["id"]: e for e in els if e["type"] == "node" and "lat" in e}
    stops = {}
    for e in els:
        t = e.get("tags", {})
        if e["type"] != "relation" or t.get("route") != "bus" or t.get("ref") not in refs:
            continue
        for m in e["members"]:
            if m["type"] == "node" and m["ref"] in nodes and m.get("role", "").startswith(("platform", "stop")):
                x, y = area.to_grid(nodes[m["ref"]]["lat"], nodes[m["ref"]]["lon"])
                if 0 <= x - c0 < W and 0 <= y - r0 < H:
                    stops.setdefault(t["ref"], {})[m["ref"]] = [round(x - c0, 2), round(y - r0, 2)]
    return [{"ref": ref, "stops": list(s.values())} for ref, s in stops.items()]


def _dam_walls(area: Area, c0: int, r0: int, height, surf, solid, M) -> list[dict]:
    """OSM dam walls drawn as areas: a crest just above the water beside them, solid like a building."""
    els = json.loads((DATA / "osm" / f"{area.name}.json").read_text())["elements"]
    nodes = {e["id"]: e for e in els if e["type"] == "node" and "lat" in e}
    H, W = surf.shape
    out = []
    for e in els:
        if e["type"] != "way" or e.get("tags", {}).get("waterway") != "dam" or e["nodes"][0] != e["nodes"][-1]:
            continue
        ring = [(lambda p: (p[0] - c0, p[1] - r0))(area.to_grid(nodes[n]["lat"], nodes[n]["lon"])) for n in e["nodes"] if n in nodes]
        if len(ring) < 4 or not any(0 <= x < W and 0 <= y < H for x, y in ring):
            continue
        img = Image.new("1", (W, H), 0)
        ImageDraw.Draw(img).polygon(ring, fill=1)
        inside = np.asarray(img)
        near = _near(inside, 12) & (surf == M["water"])
        lo = float(height[inside].min()) if inside.any() else 0.0
        level = float(np.median(height[near])) if near.any() else float(height[inside].max())
        solid[inside & (solid == 0)] = 1
        out.append({"name": e["tags"].get("name"), "ring": [[round(x, 2), round(y, 2)] for x, y in ring[:-1]],
                    "crest": round(level + 1.5, 2), "base": round(lo - 2, 2)})
    return out


TRACK_ROADS = {"motorway", "trunk", "primary", "secondary", "tertiary", "unclassified", "residential", "service", "living_street",
               "trunk_link", "primary_link", "secondary_link", "tertiary_link"}


def _tracks(area: Area, roads: list[dict], c0: int, r0: int, W: int, H: int) -> list[dict]:
    """Each `[[track]]`: its `via` places joined by the shortest drive along the streets."""
    import heapq
    path = ROOT / "landmarks.toml"
    cfgs = _landmarks().get("track", []) if path.exists() else []
    if not cfgs:
        return []
    els = json.loads((DATA / "osm" / f"{area.name}.json").read_text())["elements"]
    nodes = {e["id"]: e for e in els if e["type"] == "node" and "lat" in e}
    ways = {e["id"]: e for e in els if e["type"] == "way" and "nodes" in e}
    grid = lambda n: (lambda p: (p[0] - c0, p[1] - r0))(area.to_grid(n["lat"], n["lon"]))
    drivable = [dict(r, points=[(x - c0, y - r0) for x, y in _densify(r["points"], 8)]) for r in roads if r["type"] in TRACK_ROADS]
    key = lambda p: (round(p[0], 1), round(p[1], 1))
    adj: dict = {}
    link = lambda a, b, w: (adj.setdefault(a, []).append((b, w)), adj.setdefault(b, []).append((a, w)))
    for r in drivable:
        cost = 3.0 if r["type"] == "service" and r.get("name") is None else 1.0
        for a, b in zip(r["points"], r["points"][1:]):
            link(key(a), key(b), math.dist(a, b) * cost)
    # Join carriageways and ways whose ends stop just short of each other.
    bins: dict = {}
    for k in adj:
        bins.setdefault((int(k[0] // 6), int(k[1] // 6)), []).append(k)
    for k in list(adj):
        for i in (-1, 0, 1):
            for j in (-1, 0, 1):
                for q in bins.get((int(k[0] // 6) + i, int(k[1] // 6) + j), []):
                    if q != k and math.dist(k, q) < 4:
                        link(k, q, math.dist(k, q) + 2)
    pts = list(adj)

    def place(v):
        if "junction" in v:
            a, b = ([p for r in drivable if r.get("name") == n for p in r["points"]] for n in v["junction"])
            return min(((math.dist(p, q), p) for p in a for q in b), default=(0, None))[1]
        if "osm_way" in v:
            way = ways.get(v["osm_way"])
            return grid(nodes[way["nodes"][0 if v.get("end", "first") == "first" else -1]]) if way else None
        if "near_osm_way" in v:
            way = ways.get(v["near_osm_way"])
            ring = [grid(nodes[n]) for n in way["nodes"] if n in nodes] if way else []
            return (sum(p[0] for p in ring) / len(ring), sum(p[1] for p in ring) / len(ring)) if ring else None
        return grid({"lat": v["lat"], "lon": v["lon"]})

    def route(a, b):
        dist, prev, todo = {a: 0.0}, {}, [(0.0, a)]
        while todo:
            d, u = heapq.heappop(todo)
            if u == b:
                break
            if d > dist[u]:
                continue
            for v, w in adj[u]:
                if d + w < dist.get(v, math.inf):
                    dist[v], prev[v] = d + w, u
                    heapq.heappush(todo, (d + w, v))
        if b not in prev and a != b:
            return None
        out = [b]
        while out[-1] != a:
            out.append(prev[out[-1]])
        return out[::-1]

    out = []
    for cfg in cfgs:
        stops = [place(v) for v in cfg["via"]]
        if any(p is None for p in stops):
            print(f"  track {cfg['name']}: a place was not found")
            continue
        stops = [min(pts, key=lambda q: math.dist(q, p)) for p in stops]
        line = [stops[0]]
        for a, b in zip(stops, stops[1:]):
            leg = route(a, b)
            if leg is None:
                print(f"  track {cfg['name']}: no road between two places")
                line = None
                break
            line += leg[1:]
        if not line or not all(0 <= x < W and 0 <= y < H for x, y in line):
            continue
        out.append({"name": cfg["name"], "blurb": cfg.get("blurb", ""), "path": [[round(x, 2), round(y, 2)] for x, y in _densify(line, 6)]})
    return out


def _lilies(dam_walls: list[dict], surf, M) -> list[list[float]]:
    """Lily pads `[x, z, radius, turn, flower]` on the water by one end of each `[[lilies]]` dam wall."""
    path = ROOT / "landmarks.toml"
    cfgs = _landmarks().get("lilies", []) if path.exists() else []
    H, W = surf.shape
    rng = random.Random(7)
    out = []
    for cfg in cfgs:
        dam = next((d for d in dam_walls if d["name"] == cfg["dam"]), None)
        if not dam:
            continue
        ring = dam["ring"]
        ex, ey = min(ring, key=lambda p: p[1]) if cfg.get("end", "north") == "north" else max(ring, key=lambda p: p[1])
        reach, width = cfg.get("reach", 45), cfg.get("width", 18)
        pads, tries = [], 0
        while len(pads) < cfg.get("count", 90) and tries < 20000:
            tries += 1
            x, y = ex + rng.uniform(-reach, reach), ey + rng.uniform(-reach, reach)
            if not (0 <= x < W and 0 <= y < H) or surf[int(y), int(x)] != M["water"] or math.dist((x, y), (ex, ey)) > reach:
                continue
            if min(_seg_nearest(ring + ring[:1], x, y)[0], math.dist((x, y), (ex, ey))) > width:
                continue
            # Keep a metre off the shore so pads don't poke onto the bank.
            if any(surf[int(y + dy), int(x + dx)] != M["water"] for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)) if 0 <= int(y + dy) < H and 0 <= int(x + dx) < W):
                continue
            r = rng.uniform(0.25, 0.6)
            if any(math.dist((x, y), (p[0], p[1])) < r + p[2] for p in pads):
                continue
            pads.append([round(x, 2), round(y, 2), round(r, 2), round(rng.uniform(0, 6.28), 2), int(rng.random() < 0.18)])
        out += pads
    return out


def _playgrounds(area: Area, c0: int, r0: int, surf, solid, M) -> list[dict]:
    """Each `[[playground]]` with its OSM equipment, and a fence just inside its outline with a gate toward a road."""
    path = ROOT / "landmarks.toml"
    cfgs = _landmarks().get("playground", []) if path.exists() else []
    if not cfgs:
        return []
    els = json.loads((DATA / "osm" / f"{area.name}.json").read_text())["elements"]
    nodes = {e["id"]: e for e in els if e["type"] == "node" and "lat" in e}
    ways = {e["id"]: e for e in els if e["type"] == "way" and "nodes" in e}
    H, W = surf.shape
    grid = lambda n: (lambda p: (p[0] - c0, p[1] - r0))(area.to_grid(nodes[n]["lat"], nodes[n]["lon"]))
    out = []
    for cfg in cfgs:
        way = ways.get(cfg["area_osm_way"])
        if not way:
            continue
        ring = [grid(n) for n in way["nodes"] if n in nodes]
        if ring[0] == ring[-1]:
            ring = ring[:-1]

        def inside(x, z):
            hit = False
            for (xi, zi), (xj, zj) in zip(ring, ring[-1:] + ring[:-1]):
                if (zi > z) != (zj > z) and x < (xj - xi) * (z - zi) / (zj - zi) + xi:
                    hit = not hit
            return hit

        (lx, lz), (mx_, mz_) = max(zip(ring, ring[1:] + ring[:1]), key=lambda e: math.dist(*e))
        long_yaw = round(_heading(mx_ - lx, mz_ - lz), 3)
        kit = []
        for e in els:
            kind = e.get("tags", {}).get("playground")
            if not kind:
                continue
            if e["type"] == "node" and "lat" in e:
                x, z = grid(e["id"])
                if inside(x, z):
                    kit.append({"kind": kind, "x": round(x, 2), "z": round(z, 2), "yaw": long_yaw})
            elif e["type"] == "way" and len(e.get("nodes", [])) >= 2 and all(n in nodes for n in e["nodes"]):
                pts = [grid(n) for n in e["nodes"]]
                if all(inside(x, z) for x, z in pts):
                    (ax, az), (bx, bz) = pts[0], pts[-1]
                    kit.append({"kind": kind, "x": round((ax + bx) / 2, 2), "z": round((az + bz) / 2, 2),
                                "yaw": _heading(bx - ax, bz - az), "length": round(math.hypot(bx - ax, bz - az), 2)})
        item = {"ring": [[round(x, 2), round(z, 2)] for x, z in ring], "equipment": kit}
        if cfg.get("fence", True):
            inset, gw = cfg.get("inset", 0.5), cfg.get("gate_width", 1.4)
            edges = []
            for (ax, az), (bx, bz) in zip(ring, ring[1:] + ring[:1]):
                L = math.hypot(bx - ax, bz - az)
                if L < 0.3:
                    continue
                ux, uz = (bx - ax) / L, (bz - az) / L
                nx, nz = -uz, ux
                if not inside((ax + bx) / 2 + nx * 0.3, (az + bz) / 2 + nz * 0.3):
                    nx, nz = -nx, -nz
                edges.append(((ax + nx * inset, az + nz * inset), (bx + nx * inset, bz + nz * inset), (ux, uz), (nx, nz), L))
            target = None
            if "gate_toward_osm_way" in cfg and cfg["gate_toward_osm_way"] in ways:
                target = [grid(n) for n in ways[cfg["gate_toward_osm_way"]]["nodes"] if n in nodes]
            def score(e):
                (ax, az), (bx, bz), *_, L = e
                mx, mz = (ax + bx) / 2, (az + bz) / 2
                d = min(math.hypot(mx - x, mz - z) for x, z in _densify(target, 2)) if target else 0
                return d if L >= gw + 1 else 1e9
            gate_edge = min(edges, key=score)
            runs = []
            for e in edges:
                (ax, az), (bx, bz), (ux, uz), (nx, nz), L = e
                if e is gate_edge:
                    mx, mz = (ax + bx) / 2, (az + bz) / 2
                    runs += [[[ax, az], [mx - ux * gw / 2, mz - uz * gw / 2]], [[mx + ux * gw / 2, mz + uz * gw / 2], [bx, bz]]]
                    gate = {"x": round(mx, 2), "z": round(mz, 2), "along": [round(ux, 4), round(uz, 4)], "inward": [round(nx, 4), round(nz, 4)], "width": gw}
                else:
                    runs.append([[ax, az], [bx, bz]])
            runs = [[[round(x, 2), round(z, 2)] for x, z in r] for r in runs]
            for r in runs:
                for x, z in _densify(r, 0.5):
                    if 0 <= x < W and 0 <= z < H and solid[int(z), int(x)] == 0 and surf[int(z), int(x)] != M["asphalt"]:
                        solid[int(z), int(x)] = FENCE
            for k in np.arange(-gw / 2 + 0.2, gw / 2 - 0.1, 0.25):
                x, z = gate["x"] + gate["along"][0] * k, gate["z"] + gate["along"][1] * k
                if 0 <= x < W and 0 <= z < H and solid[int(z), int(x)] == FENCE:
                    solid[int(z), int(x)] = 0
            item["fence"] = {"kind": "playground_fence", "height": cfg.get("fence_height", 1.2), "runs": runs, "gate": gate}
        out.append(item)
    return out


def _entry_signs(area: Area, roads: list[dict], c0: int, r0: int, surf, M) -> list[dict]:
    """A freestanding sign for each `[[entry_sign]]`, inside its OSM area where it comes closest to the named road."""
    path = ROOT / "landmarks.toml"
    cfgs = _landmarks().get("entry_sign", []) if path.exists() else []
    if not cfgs:
        return []
    els = json.loads((DATA / "osm" / f"{area.name}.json").read_text())["elements"]
    nodes = {e["id"]: e for e in els if e["type"] == "node" and "lat" in e}
    ways = {e["id"]: e for e in els if e["type"] == "way" and "nodes" in e}
    H, W = surf.shape
    out = []
    for cfg in cfgs:
        way = ways.get(cfg["area_osm_way"])
        road = [p for r in roads if r["name"] == cfg["road"] for p in _densify(r["points"], 2)]
        if not way or not road:
            continue
        ring = [(lambda p: (p[0] - c0, p[1] - r0))(area.to_grid(nodes[n]["lat"], nodes[n]["lon"])) for n in way["nodes"] if n in nodes]
        d, (px, py), (rx, ry) = min((math.dist(p, q), p, q) for p in _densify(ring, 1) for q in road)
        ux, uy = (rx - px) / (d or 1), (ry - py) / (d or 1)
        # Step inside the area (or out toward the road) until clear of road, footpath and water.
        sgn = 1 if cfg.get("outside") else -1
        for back in np.arange(1.0, 12.0, 0.5):
            x, y = px + sgn * ux * back, py + sgn * uy * back
            if 0 <= x < W and 0 <= y < H and surf[int(y), int(x)] not in (M["asphalt"], M["paving"], M["water"]):
                break
        out.append({"kind": "entry_sign", "name": cfg["name"], "colours": cfg.get("colours", ["#1d3557", "#ffffff"]),
                    "x": round(x, 2), "z": round(y, 2), "facing": _heading(ux, uy), "big": True})
    return out


def _shop_signs(world: Path, roads: list[dict], c0: int, r0: int, W: int, H: int) -> list[dict]:
    """A shopfront sign for each `[[shop]]`: on a named OSM building, or the nearest building to a spot along a street."""
    path = ROOT / "landmarks.toml"
    shops = _landmarks().get("shop", []) if path.exists() else []
    if not shops:
        return []
    blds = [dict(b, ring=[(x - c0, y - r0) for x, y in b["footprint"][0]]) for b in json.loads((world / "buildings.json").read_text())]
    lines = lambda name: [r["points"] for r in roads if r["name"] == name]
    big = [r["points"] for r in roads if r["type"] in ("trunk", "primary", "secondary", "tertiary")]

    def nearest_on(polys, x, y):
        best = None
        for pts in polys:
            for (ax, ay), (bx, by) in zip(pts, pts[1:]):
                dx, dy = bx - ax, by - ay
                L = dx * dx + dy * dy or 1e-9
                t = max(0.0, min(1.0, ((x - ax) * dx + (y - ay) * dy) / L))
                px, py = ax + dx * t, ay + dy * t
                d = math.hypot(x - px, y - py)
                if best is None or d < best[0]:
                    best = (d, px, py, dx / L ** 0.5, dy / L ** 0.5)
        return best

    out = []
    for sh in shops:
        if "building_osm_name" in sh:
            b = next((b for b in blds if b.get("name") == sh["building_osm_name"]), None)
            if not b:
                continue
            cx, cy = sum(p[0] for p in b["ring"]) / len(b["ring"]), sum(p[1] for p in b["ring"]) / len(b["ring"])
            road = nearest_on(big, cx, cy)
            if not road:
                continue
            tx, ty = road[1], road[2]
        else:
            jn = min(((math.dist(p, q), p) for a in lines(sh["street"]) for p in a for b_ in lines(sh["near"]) for q in b_), default=None)
            if not jn:
                continue
            road = nearest_on(lines(sh["street"]), *jn[1])
            ux, uy = road[3], road[4]
            if uy > 0:
                ux, uy = -ux, -uy
            tx, ty = jn[1][0] + ux * sh.get("along", 0), jn[1][1] + uy * sh.get("along", 0)
            nx, ny = -uy, ux
            if (nx > 0) != (sh.get("side", "east") == "east"):
                nx, ny = -nx, -ny
            cand = [b for b in blds if 0 <= b["ring"][0][0] < W and 0 <= b["ring"][0][1] < H
                    and math.dist(b["ring"][0], (tx, ty)) < 90
                    and (sum(p[0] for p in b["ring"]) / len(b["ring"]) - tx) * nx + (sum(p[1] for p in b["ring"]) / len(b["ring"]) - ty) * ny > 0]
            if not cand:
                continue
            b = min(cand, key=lambda c: nearest_on([c["ring"] + c["ring"][:1]], tx, ty)[0])
        ring = b["ring"] + b["ring"][:1]
        d, qx, qy, ex, ey = nearest_on([ring], tx, ty)
        fx, fy = tx - qx, ty - qy
        fl = math.hypot(fx, fy) or 1
        out.append({"kind": "shopfront", "name": sh["name"], "tagline": sh.get("tagline", ""), "colours": sh.get("colours", ["#1d3557", "#ffffff"]),
                    "x": round(qx + fx / fl * 0.25, 2), "z": round(qy + fy / fl * 0.25, 2), "facing": _heading(fx / fl, fy / fl),
                    "width": sh.get("width", 6), "height": sh.get("height", 1.1), "mount": min(sh.get("mount", 3.4), max(2.4, b["height_m"] - 0.4 - sh.get("height", 1.1) / 2)),
                    "awning": sh.get("awning", True)})
    return out


# Category: (tagline, colours, priority); lower priority wins a crowded shopfront.
SHOP_STYLES = {
    "supermarket": ("SUPERMARKET", ["#1f6f43", "#ffffff"], 0),
    "fast_food": ("TAKEAWAY", ["#b3261e", "#ffffff"], 0),
    "cafe": ("CAFE", ["#5b3a29", "#fff3e0"], 0),
    "bakery": ("BAKERY", ["#c58b2b", "#ffffff"], 1),
    "ice_cream": ("ICE CREAM", ["#e86aa6", "#ffffff"], 1),
    "restaurant": ("RESTAURANT", ["#7a1f3d", "#ffffff"], 1),
    "pharmacy": ("PHARMACY", ["#0b6e4f", "#ffffff"], 2),
    "fuel": ("SERVICE STATION", ["#333333", "#ffd43b"], 2),
    "pub": ("HOTEL", ["#3b2a1a", "#f2d27a"], 2),
    "mall": ("SHOPPING CENTRE", ["#2b2d42", "#ffffff"], -1),
}
ANCHORS = {"supermarket", "department_store"}
EATERIES = {"cafe", "fast_food", "restaurant", "pub", "bar", "ice_cream", "pharmacy", "fuel"}
NOT_STREET = {"footway", "path", "cycleway", "steps", "pedestrian", "track", "bridleway", "service"}


def _inside(ring, x: float, y: float) -> bool:
    hit = False
    for (ax, ay), (bx, by) in zip(ring, ring[1:] + ring[:1]):
        if (ay > y) != (by > y) and x < ax + (y - ay) * (bx - ax) / (by - ay):
            hit = not hit
    return hit


def _seg_nearest(pts, x: float, y: float):
    best = (math.inf, x, y)
    for (ax, ay), (bx, by) in zip(pts, pts[1:]):
        dx, dy = bx - ax, by - ay
        t = max(0.0, min(1.0, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy or 1e-9)))
        px, py = ax + dx * t, ay + dy * t
        d = math.hypot(x - px, y - py)
        if d < best[0]:
            best = (d, px, py)
    return best


def _osm_shops(area: Area, world: Path, roads: list[dict], c0: int, r0: int, W: int, H: int, placed: list[dict], cap: int = 140) -> list[dict]:
    """A shopfront sign for each named OSM shop or eatery on a street front (not inside a mall), on its building's street face."""
    els = json.loads((DATA / "osm" / f"{area.name}.json").read_text())["elements"]
    nodes = {e["id"]: e for e in els if e["type"] == "node" and "lat" in e}
    grid = lambda n: (lambda p: (p[0] - c0, p[1] - r0))(area.to_grid(n["lat"], n["lon"]))
    ways = [e for e in els if e["type"] == "way" and "nodes" in e]
    malls = [(w["tags"].get("name"), [grid(nodes[n]) for n in w["nodes"] if n in nodes]) for w in ways if w.get("tags", {}).get("shop") == "mall"]
    taken = {sg["name"].lower() for sg in placed if sg.get("kind") == "shopfront"} | {"bunnings warehouse"}
    shops = []
    for e in els:
        t = e.get("tags", {})
        kind = t.get("amenity") if t.get("amenity") in EATERIES else t.get("shop")
        if not kind or not t.get("name") or t["name"].lower() in taken:
            continue
        if e["type"] == "node" and "lat" in e:
            x, y = grid(e)
        elif e["type"] == "way" and "nodes" in e:
            ring = [grid(nodes[n]) for n in e["nodes"] if n in nodes]
            if not ring:
                continue
            x, y = sum(p[0] for p in ring) / len(ring), sum(p[1] for p in ring) / len(ring)
        else:
            continue
        if not (0 <= x < W and 0 <= y < H) or kind == "mall":
            continue
        mall = next((r for _, r in malls if _inside(r, x, y)), None)
        if mall is None or kind in ANCHORS:
            shops.append((SHOP_STYLES.get(kind, ("", [], 3))[2], kind, t["name"], x, y, mall))
    for name, ring in malls:
        cx, cy = sum(p[0] for p in ring) / len(ring), sum(p[1] for p in ring) / len(ring)
        if name and 0 <= cx < W and 0 <= cy < H:
            shops.append((-1, "mall", name, cx, cy, ring))
    shops.sort(key=lambda s: s[0])

    streets = [r["points"] for r in roads if r["type"] not in NOT_STREET]
    bins: dict = {}
    for b in json.loads((world / "buildings.json").read_text()):
        ring = [(x - c0, y - r0) for x, y in b["footprint"][0]]
        cx, cy = sum(p[0] for p in ring) / len(ring), sum(p[1] for p in ring) / len(ring)
        bins.setdefault((int(cx // 50), int(cy // 50)), []).append((ring, b["height_m"]))
    near_blds = lambda x, y: [b for i in (-1, 0, 1) for j in (-1, 0, 1) for b in bins.get((int(x // 50) + i, int(y // 50) + j), [])]
    road_bins: dict = {}
    for pts in streets:
        for a, b in zip(pts, pts[1:]):
            for q in (a, b):
                road_bins.setdefault((int(q[0] // 40), int(q[1] // 40)), []).append((tuple(a), tuple(b)))

    out, spots = [], [(sg["x"], sg["z"]) for sg in placed if sg.get("kind") == "shopfront"]
    for _, kind, name, x, y, mall in shops:
        if mall:
            # Big tenants of a shopping centre go on its outside wall nearest to them; the centre's own sign faces the street.
            inner = {id(r): (r, hh) for b in bins.values() for r, hh in b if _inside(mall, *r[0])}
            if not inner:
                continue
            if kind == "mall":
                road = min((_seg_nearest(p, x, y) for p in streets), default=None)
                if not road:
                    continue
                ring = min((r for r, _ in inner.values()), key=lambda r: _seg_nearest(r + r[:1], road[1], road[2])[0])
                d, qx, qy = _seg_nearest(ring + ring[:1], road[1], road[2])
                fx, fy = (road[1] - qx) / (d or 1), (road[2] - qy) / (d or 1)
            else:
                rings = [r for r, _ in inner.values()]
                ring = next((r for r in rings if _inside(r, x, y)), None) or min(rings, key=lambda r: _seg_nearest(r + r[:1], x, y)[0])
                d, qx, qy = _seg_nearest(ring + ring[:1], x, y)
                if _inside(ring, x, y):
                    fx, fy = (qx - x) / (d or 1), (qy - y) / (d or 1)
                else:
                    fx, fy = (x - qx) / (d or 1), (y - qy) / (d or 1)
            h = inner[id(ring)][1]
            if any(math.dist((qx, qy), p) < 12 for p in spots):
                continue
        else:
            segs = {s for i in (-1, 0, 1) for j in (-1, 0, 1) for s in road_bins.get((int(x // 40) + i, int(y // 40) + j), [])}
            road = min((_seg_nearest(list(s), x, y) for s in segs), default=None)
            if not road or road[0] > 35:
                continue
            cands = [(0.0 if _inside(r, x, y) else _seg_nearest(r + r[:1], x, y)[0], r, h) for r, h in near_blds(x, y)]
            cands = [c for c in cands if c[0] < 12]
            if not cands:
                continue
            _, ring, h = min(cands, key=lambda c: c[0])
            d, qx, qy = _seg_nearest(ring + ring[:1], road[1], road[2])
            if d > 30 or any(math.dist((qx, qy), p) < 7 for p in spots):
                continue
            fx, fy = (road[1] - qx) / (d or 1), (road[2] - qy) / (d or 1)
        tag, colours, _ = SHOP_STYLES.get(kind, (kind.replace("_", " ").upper(), ["#1d3557", "#ffffff"], 3))
        if tag and tag.split()[0].lower() in name.lower():
            tag = ""
        big = 1.8 if mall else 1.0
        width = round(min(8.0 * big, max(3.5, len(name) * 0.42 * big + 1)), 1)
        out.append({"kind": "shopfront", "name": name, "tagline": tag, "colours": colours, "res": 512,
                    "x": round(qx + fx * 0.25, 2), "z": round(qy + fy * 0.25, 2), "facing": _heading(fx, fy),
                    "width": width, "height": big, "mount": min(5.5 if mall else 3.4, max(2.4, h - 0.6 - big / 2)),
                    "awning": not mall and (kind in EATERIES or kind in SHOP_STYLES)})
        spots.append((qx, qy))
        if len(out) >= cap:
            break
    return out


def _park_road_signs(area: Area, c0: int, r0: int, props: list[dict], surf, M) -> list[dict]:
    """A fire danger sign at the gate of each `[[park_road]]` and numbered section signs where its picnic spots start."""
    path = ROOT / "landmarks.toml"
    cfgs = _landmarks().get("park_road", []) if path.exists() else []
    if not cfgs:
        return []
    els = json.loads((DATA / "osm" / f"{area.name}.json").read_text())["elements"]
    nodes = {e["id"]: e for e in els if e["type"] == "node" and "lat" in e}
    ways = {e["id"]: e for e in els if e["type"] == "way" and "nodes" in e}
    H, W = surf.shape
    out = []
    for cfg in cfgs:
        way = ways.get(cfg["osm_way"])
        if not way:
            continue
        line = [(x - c0, y - r0) for x, y in (area.to_grid(nodes[n]["lat"], nodes[n]["lon"]) for n in way["nodes"] if n in nodes)]
        segs, acc = [], 0.0
        for (ax, ay), (bx, by) in zip(line, line[1:]):
            L = math.hypot(bx - ax, by - ay) or 1e-6
            segs.append((ax, ay, (bx - ax) / L, (by - ay) / L, L, acc))
            acc += L

        def at(s):
            for ax, ay, tx, ty, L, a0 in segs:
                if s <= a0 + L or (ax, ay, tx, ty, L, a0) == segs[-1]:
                    return ax + tx * (s - a0), ay + ty * (s - a0), tx, ty

        def project(x, y):
            best = None
            for ax, ay, tx, ty, L, a0 in segs:
                t = max(0.0, min(L, (x - ax) * tx + (y - ay) * ty))
                px, py = ax + tx * t, ay + ty * t
                d = math.hypot(x - px, y - py)
                side = 1 if (x - px) * ty - (y - py) * tx > 0 else -1
                if best is None or d < best[0]:
                    best = (d, a0 + t, side)
            return best

        def place(s, side, kind, **extra):
            x, y, tx, ty = at(s)
            # Left of travel is (ty, -tx); step out until the post is off the road.
            for off in np.arange(cfg.get("edge", 4.0), 12, 0.5):
                px, py = x + side * ty * off, y - side * tx * off
                if 0 <= px < W and 0 <= py < H and surf[int(py), int(px)] != M["asphalt"]:
                    break
            out.append(dict(kind=kind, x=round(px, 2), z=round(py, 2), facing=_heading(-tx, -ty), **extra))

        if cfg.get("fire_danger"):
            place(8, -1, "fire_danger", level=cfg.get("fire_level", "high"))
        if cfg.get("park_name"):
            place(14, 1, "park_notice", name=cfg["park_name"], big=True)
        if cfg.get("speed_limit"):
            place(30, -1, "speed_limit", limit=cfg["speed_limit"])
        for frac in cfg.get("wildlife_at", []):
            place(acc * frac, -1, "wildlife_warning", animal=cfg.get("wildlife", "wallaby"))
        for frac, text in cfg.get("notices", []):
            place(acc * frac, 1, "park_notice", name=text)
        if cfg.get("sections"):
            spots = sorted(p for p in (project(q["x"], q["z"]) for q in props) if p[0] < cfg.get("within", 60))
            spots.sort(key=lambda p: p[1])
            groups = []
            for d, s, side in spots:
                if groups and s - groups[-1][-1][0] < cfg.get("gap", 70):
                    groups[-1].append((s, side))
                else:
                    groups.append([(s, side)])
            for i, g in enumerate(groups):
                sides = [sd for _, sd in g]
                place(max(g[0][0] - 10, 4), 1 if sides.count(1) >= sides.count(-1) else -1, "park_section", name=f"Section {i + 1}")
    return out


def _shore_spot(ring, road_name, surf, solid, M, c0: int, r0: int):
    """A dry, clear spot on the edge of a pool, on the side nearest a road; with the heading from it to the water."""
    H, W = surf.shape
    x0, y0 = max(int(min(p[0] for p in ring)) - 10, 0), max(int(min(p[1] for p in ring)) - 10, 0)
    x1, y1 = min(int(max(p[0] for p in ring)) + 10, W), min(int(max(p[1] for p in ring)) + 10, H)
    img = Image.new("1", (x1 - x0, y1 - y0), 0)
    ImageDraw.Draw(img).polygon([(x - x0, y - y0) for x, y in ring], fill=1)
    pool = np.asarray(img) & (surf[y0:y1, x0:x1] == M["water"])
    edge = ~pool & _near(pool, 1) & (solid[y0:y1, x0:x1] == 0) & (surf[y0:y1, x0:x1] != M["water"])
    cand = np.argwhere(edge)
    if not len(cand):
        return None
    target = (sum(p[0] for p in ring) / len(ring), y0)
    if road_name:
        world_roads = json.loads((DATA / "world" / _AREA_NAME[0] / "roads.json").read_text())
        pts = [(x - c0, y - r0) for r in world_roads if r.get("name") == road_name for x, y in r["points"]]
        if pts:
            target = min(pts, key=lambda p: math.dist(p, ((x0 + x1) / 2, (y0 + y1) / 2)))
    r_, c_ = min(cand, key=lambda rc: math.dist((rc[1] + x0, rc[0] + y0), target))
    wy, wx = np.argwhere(pool).mean(0)
    x, y = float(c_ + x0 + 0.5), float(r_ + y0 + 0.5)
    return [x, y, _heading(wx + x0 - x, wy + y0 - y)]


def _near(mask: np.ndarray, r: int) -> np.ndarray:
    """Cells within a (2r+1)-square of any set cell."""
    c = np.pad(mask.astype(np.int32), ((r + 1, r), (r + 1, r))).cumsum(0).cumsum(1)
    n = 2 * r + 1
    return (c[n:, n:] - c[:-n, n:] - c[n:, :-n] + c[:-n, :-n]) > 0


def _wildlife_spots(kind: str, line, within: float, surf, solid, M, most: int = 120) -> list:
    """Where a kind of water wildlife can be placed within `within` metres of a road."""
    H, W = surf.shape
    xs, ys = [p[0] for p in line], [p[1] for p in line]
    pad = int(within) + 60
    x0, y0 = max(int(min(xs)) - pad, 0), max(int(min(ys)) - pad, 0)
    x1, y1 = min(int(max(xs)) + pad, W), min(int(max(ys)) + pad, H)
    water = surf[y0:y1, x0:x1] == M["water"]
    land = ~water
    road = np.zeros_like(water)
    for x, y in _densify(line, 1.0):
        if x0 <= x < x1 and y0 <= y < y1:
            road[int(y) - y0, int(x) - x0] = True
    near_road = _near(road, int(within))
    if kind == "ski_jump":
        for r in (150, 120, 100, 80, 60, 40):
            open_water = water & ~_near(land, r) & near_road
            if open_water.any():
                cy, cx = np.argwhere(open_water).mean(0)
                cand = np.argwhere(open_water)
                r_, c_ = cand[np.argmin((cand[:, 0] - cy) ** 2 + (cand[:, 1] - cx) ** 2)]
                return [[int(c_) + x0 + 0.5, int(r_) + y0 + 0.5]]
        return []
    ok = {
        "duck": lambda: water & _near(land, 25) & ~_near(land, 4),
        "water_dragon": lambda: land & _near(water, 2) & (solid[y0:y1, x0:x1] == 0) & (surf[y0:y1, x0:x1] != M["asphalt"]),
        "lake_monster": lambda: water & ~_near(land, 45),
        "turtle": lambda: water & _near(land, 30) & ~_near(land, 3),
        "wallaby": lambda: np.isin(surf[y0:y1, x0:x1], [M[n] for n in ("forest_floor", "scrub", "grass")]) & ~_near(water, 4)
                           & (solid[y0:y1, x0:x1] == 0) & ~_near(surf[y0:y1, x0:x1] == M["asphalt"], 3),
    }[kind]() & near_road
    cand = np.argwhere(ok)
    if len(cand) > most:
        cand = cand[np.random.default_rng(7).choice(len(cand), most, replace=False)]
    return [[int(c) + x0 + 0.5, int(r) + y0 + 0.5] for r, c in cand]


def _detail_ways(area: Area, c0: int, r0: int) -> list:
    path = ROOT / "landmarks.toml"
    wanted = _landmarks().get("detail", []) if path.exists() else []
    if not wanted:
        return []
    els = json.loads((DATA / "osm" / f"{area.name}.json").read_text())["elements"]
    nodes = {e["id"]: e for e in els if e["type"] == "node" and "lat" in e}
    out = []
    for e in els:
        if e["type"] != "way":
            continue
        for d in wanted:
            if e["id"] == d.get("osm_way") or (d.get("name") and e.get("tags", {}).get("name") == d["name"] and "highway" in e["tags"]):
                pts = [area.to_grid(nodes[n]["lat"], nodes[n]["lon"]) for n in e["nodes"] if n in nodes]
                out.append(([(x - c0, y - r0) for x, y in pts], d.get("radius", DETAIL_M)))
                break
    return out


def _detail_grid(routes, W: int, H: int, cell: int = 10) -> _Detail:
    gx = (np.arange(W // cell + 1) + 0.5) * cell
    gy = (np.arange(H // cell + 1) + 0.5) * cell
    d2 = np.full((len(gy), len(gx)), np.inf)
    for route, radius in routes:
        for x, y in _densify(route, cell):
            d2 = np.minimum(d2, ((gx[None, :] - x) ** 2 + (gy[:, None] - y) ** 2) / radius ** 2)
    return _Detail(d2 <= 1, cell)


def _ground_tiles(out: Path, surf, pal, M, footpaths, roads, marked, detail: _Detail, nprng) -> dict:
    H, W = surf.shape
    folder = out / "tiles"
    folder.mkdir(exist_ok=True)
    for old in folder.glob("*.jpg"):
        old.unlink()
    soft_ids = [M[n] for n in ("grass", "garden", "forest_floor", "scrub", "cemetery", "wetland")]
    asphalt = tuple(int(v) for v in pal[M["asphalt"]])
    near = lambda line, a, b, c, d: any(a <= x <= c and b <= y <= d for x, y in line[::3]) or any(a <= x <= c and b <= y <= d for x, y in line[-1:])
    listing = []
    for y0 in range(0, H, TILE_M):
        for x0 in range(0, W, TILE_M):
            w, h = min(TILE_M, W - x0), min(TILE_M, H - y0)
            ppm = TEX_PX_PER_M if detail.overlaps(x0, y0, x0 + w, y0 + h) else FAR_PX_PER_M
            s = max(1, math.ceil(ppm))
            pad = 4
            xa, ya, xb, yb = max(x0 - pad, 0), max(y0 - pad, 0), min(x0 + w + pad, W), min(y0 + h + pad, H)
            sub = surf[ya:yb, xa:xb]
            tex = np.repeat(np.repeat(pal[sub], s, 0), s, 1)
            soft = np.repeat(np.repeat(np.isin(sub, soft_ids), s, 0), s, 1)
            tex += (nprng.normal(0, 7, tex.shape[:2]).astype(np.float32) * np.where(soft, 1.0, 0.35))[..., None]
            img = Image.fromarray(np.clip(tex, 0, 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(1.1 * s / TEX_PX_PER_M))
            box = (xa - 30, ya - 30, xb + 30, yb + 30)
            fp = [l for l in footpaths if near(l, *box)]
            rd = [r for r in roads if near(r["points"], *box)]
            img = _crisp_layer(img, fp, FOOTPATH_M, (196, 192, 183), nprng, s, xa, ya)
            img = _crisp_layer(img, [r["points"] for r in rd], [r.get("width_m", 6) for r in rd], asphalt, nprng, s, xa, ya)
            d = ImageDraw.Draw(img)
            for line in marked:
                if near(line, *box):
                    _dashes(d, [((x - xa) * s, (y - ya) * s) for x, y in line], on=3 * s, off=5 * s, fill=(236, 236, 228), width=1)
            img = img.crop(((x0 - xa) * s, (y0 - ya) * s, (x0 - xa + w) * s, (y0 - ya + h) * s))
            size = (max(1, round(w * ppm)), max(1, round(h * ppm)))
            if img.size != size:
                img = img.resize(size, Image.LANCZOS)
            name = f"tiles/g_{x0 // TILE_M}_{y0 // TILE_M}.jpg"
            img.save(out / name, quality=86)
            listing.append({"file": name, "x": x0, "z": y0, "w": w, "h": h})
    return {"size": TILE_M, "list": listing}


def _minimap(out: Path, surf, pal, M, roads):
    step = round(1 / MINIMAP_PX_PER_M)
    img = Image.fromarray(np.clip(pal[surf[::step, ::step]], 0, 255).astype(np.uint8))
    d = ImageDraw.Draw(img)
    colour = tuple(int(v) for v in pal[M["asphalt"]])
    for r in roads:
        pts = [(x * MINIMAP_PX_PER_M, y * MINIMAP_PX_PER_M) for x, y in r["points"]]
        if len(pts) > 1:
            d.line(pts, fill=colour, width=max(1, round(r.get("width_m", 6) * MINIMAP_PX_PER_M)))
    img.save(out / "minimap.jpg", quality=82)


def _dashes(d: ImageDraw.ImageDraw, pts, on: float, off: float, fill, width: int):
    carry, drawing = 0.0, True
    for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
        seg = math.hypot(x1 - x0, y1 - y0)
        t = 0.0
        while t < seg:
            step = min((on if drawing else off) - carry, seg - t)
            if drawing:
                a, b = t / seg, (t + step) / seg
                d.line((x0 + (x1 - x0) * a, y0 + (y1 - y0) * a, x0 + (x1 - x0) * b, y0 + (y1 - y0) * b), fill=fill, width=width)
            t += step
            carry += step
            if carry >= (on if drawing else off) - 1e-6:
                carry, drawing = 0.0, not drawing


def _named_roads(all_roads: list[dict], c0: int, r0: int, W: int, H: int) -> list[dict]:
    out = []
    for r in all_roads:
        pts = [(x - c0, y - r0) for x, y in r["points"]]
        if not r.get("name") or not any(0 <= x < W and 0 <= y < H for x, y in pts):
            continue
        out.append({"name": r["name"], "type": r["type"], "width": r.get("width_m", 6),
                    "oneway": r.get("oneway", False), "lanes": r.get("lanes"),
                    "points": [[round(x, 2), round(y, 2)] for x, y in pts]})
    return out


def _heading(dx: float, dz: float) -> float:
    return round(math.atan2(dx, -dz), 4)


def _junction_signs(roads: list[dict], surf, solid, M) -> list[dict]:
    """A name post on a free corner of each junction of differently named roads."""
    H, W = surf.shape
    at = {}
    for r in roads:
        pts = r["points"]
        for i, (x, z) in enumerate(pts):
            nb = pts[i + 1] if i + 1 < len(pts) else pts[i - 1]
            at.setdefault((round(x), round(z)), {})[r["name"]] = (r, nb)
    junctions = []
    for (x, z), by_name in at.items():
        if len(by_name) < 2 or not (0 <= x < W and 0 <= z < H):
            continue
        if any(math.hypot(x - jx, z - jz) < 15 and set(by_name) == set(jn) for jx, jz, jn in junctions):
            continue
        junctions.append((x, z, by_name))
    signs = []
    for x, z, by_name in junctions:
        names = sorted(by_name, key=lambda n: -by_name[n][0]["width"])[:2]
        reach = max(by_name[n][0]["width"] for n in names) / 2 + 2.5
        blades = []
        for n in names:
            nx, nz = by_name[n][1]
            blades.append({"name": n, "heading": _heading(nx - x, nz - z)})
        best = None
        for k in range(8):
            a = math.pi / 8 + k * math.pi / 4
            for d in (reach, reach + 1.5, reach + 3):
                px, pz = x + math.sin(a) * d, z - math.cos(a) * d
                ix, iz = int(px), int(pz)
                if 0 <= ix < W and 0 <= iz < H and solid[iz, ix] == 0 and surf[iz, ix] != M["asphalt"]:
                    if best is None or d < best[0]:
                        best = (d, px, pz)
                    break
        if best:
            signs.append({"kind": "street_name", "x": round(best[1], 2), "z": round(best[2], 2), "blades": blades})
    return signs


def _landmark_signs(roads: list[dict], height, surf, M, c0: int, r0: int) -> list[dict]:
    path = ROOT / "landmarks.toml"
    if not path.exists():
        return []
    H, W = surf.shape
    asphalt = np.argwhere(surf == M["asphalt"])
    out = []
    for sg in _landmarks().get("sign", []):
        if "next_to" in sg:
            anchor = next((o for o in out if o["kind"] == sg["next_to"]), None)
            if not anchor:
                continue
            f = anchor["facing"]
            fx, fz, rx, rz = math.sin(f), -math.cos(f), math.cos(f), math.sin(f)
            x = anchor["x"] + rx * sg.get("along", 0) - fx * sg.get("back", 0)
            z = anchor["z"] + rz * sg.get("along", 0) - fz * sg.get("back", 0)
            item = {k: v for k, v in sg.items() if k not in ("next_to", "along", "back")}
            out.append(dict(item, x=round(x, 2), z=round(z, 2), facing=f))
            continue
        if sg["kind"] == "no_right_turn":
            ways = [r for r in roads if r["name"] == sg["street"]]
            ends = [(r["points"][-1], r["points"][-2], r["width"]) for r in ways] + \
                   [(r["points"][0], r["points"][1], r["width"]) for r in ways]
            ends = [e for e in ends if 0 <= e[0][0] < W and 0 <= e[0][1] < H]
            if not ends:
                continue
            (qx, qz), (px, pz), width = min(ends, key=lambda e: height[int(e[0][1]), int(e[0][0])])
            n = math.hypot(qx - px, qz - pz) or 1
            dx, dz = (qx - px) / n, (qz - pz) / n
            side = width / 2 + 1.2
            out.append({"kind": "no_right_turn", "x": round(qx - dx * 4 + dz * side, 2),
                        "z": round(qz - dz * 4 - dx * side, 2), "facing": _heading(-dx, -dz)})
        else:
            if "lat" in sg:
                sg = dict(sg, x=_CTX["area"].to_grid(sg["lat"], sg["lon"])[0], y=_CTX["area"].to_grid(sg["lat"], sg["lon"])[1])
            if "target_lat" in sg:
                sg = dict(sg, target_x=_CTX["area"].to_grid(sg["target_lat"], sg["target_lon"])[0], target_y=_CTX["area"].to_grid(sg["target_lat"], sg["target_lon"])[1])
            x, z = sg["x"] - c0, sg["y"] - r0
            if not (0 <= x < W and 0 <= z < H):
                continue
            d = ((asphalt[:, 1] + 0.5 - x) ** 2 + (asphalt[:, 0] + 0.5 - z) ** 2)
            rz, rx = asphalt[int(np.argmin(d))]
            facing = math.radians(sg["facing_deg"]) if "facing_deg" in sg else _heading(rx + 0.5 - x, rz + 0.5 - z)
            item = {"kind": sg["kind"], "name": sg.get("name"), "x": round(x, 2), "z": round(z, 2), "facing": facing}
            if "target_x" in sg:
                # Arrow angle as the reader sees it: 0 = straight ahead, positive = to the right.
                to = math.atan2(sg["target_x"] - c0 - x, -(sg["target_y"] - r0 - z))
                item["arrow"] = round((to - facing - math.pi + math.pi) % (2 * math.pi) - math.pi, 3)
            out.append(item)
    return out


def _critters(area: Area, c0: int, r0: int, surf, solid, M) -> list[dict]:
    path = ROOT / "landmarks.toml"
    groups = _landmarks().get("critters", []) if path.exists() else []
    if not groups:
        return []
    els = json.loads((DATA / "osm" / f"{area.name}.json").read_text())["elements"]
    nodes = {e["id"]: e for e in els if e["type"] == "node" and "lat" in e}
    ways = {e["id"]: e for e in els if e["type"] == "way" and "nodes" in e}
    out = []
    for g in groups:
        if "water_osm_way" in g:
            way = ways.get(g["water_osm_way"])
            if way:
                ring = [(lambda p: (p[0] - c0, p[1] - r0))(area.to_grid(nodes[n]["lat"], nodes[n]["lon"])) for n in way["nodes"] if n in nodes]
                spot = _shore_spot(ring, g.get("facing_road"), surf, solid, M, c0, r0)
                if spot:
                    out.append({"kind": g["kind"], "count": 1, "spots": [spot[:2]], "facing": spot[2], "name": way.get("tags", {}).get("name")})
            continue
        if "near_osm_way" in g:
            way = ways.get(g["near_osm_way"])
            if way:
                line = [area.to_grid(nodes[n]["lat"], nodes[n]["lon"]) for n in way["nodes"] if n in nodes]
                spots = _wildlife_spots(g["kind"], [(x - c0, y - r0) for x, y in line], g.get("within", 150), surf, solid, M)
                out.append({"kind": g["kind"], "count": g.get("count", 4), "spots": spots, "name": g.get("name")})
            continue
        way = ways.get(g["area_osm_way"])
        if not way:
            continue
        ring = []
        for n in way["nodes"]:
            if n in nodes:
                x, y = area.to_grid(nodes[n]["lat"], nodes[n]["lon"])
                ring.append([round(x - c0, 2), round(y - r0, 2)])
        out.append({"kind": g["kind"], "count": g.get("count", 4), "ring": ring, "name": way.get("tags", {}).get("name")})
    return out


def _ocean(surf, M) -> np.ndarray:
    from scipy import ndimage as ndi

    lab, n = ndi.label(surf == M["water"])
    return lab == 1 + int(np.argmax(np.bincount(lab.ravel())[1:])) if n else np.zeros(surf.shape, bool)


def _fill_beaches(surf, M, gap: int = 40):
    """OSM beaches often stop short of the sea: unmapped ground between the sand and the ocean becomes sand."""
    ocean = _ocean(surf, M)
    surf[(surf == M["garden"]) & _near(surf == M["sand"], gap) & _near(ocean, gap)] = M["sand"]


def _surf(surf, M, step: int = 6) -> list:
    """Ocean beaches as chains of [x, z, nx, nz]: waterline points every `step` metres and the way out to sea."""
    from scipy import ndimage as ndi
    from scipy.spatial import cKDTree

    ocean = _ocean(surf, M)
    ys, xs = np.nonzero(ocean & ndi.binary_dilation(surf == M["sand"], iterations=2))
    if not len(xs):
        return []
    _, block, count = np.unique((ys // step) * 100000 + xs // step, return_inverse=True, return_counts=True)
    px, py = np.bincount(block, xs) / count + 0.5, np.bincount(block, ys) / count + 0.5
    gy, gx = np.gradient(ndi.uniform_filter(ocean.astype(np.float32), 21))
    nx, ny = gx[py.astype(int), px.astype(int)], gy[py.astype(int), px.astype(int)]
    keep = np.hypot(nx, ny) > 1e-3
    pts = np.c_[px, py][keep]
    nrm = np.c_[nx, ny][keep] / np.hypot(nx, ny)[keep][:, None]
    # Surf only where open sea lies ahead, not on lagoon banks.
    H, W = ocean.shape
    open_sea = np.ones(len(pts), bool)
    for d in range(10, 130, 10):
        qx, qy = (pts[:, 0] + nrm[:, 0] * d).astype(int), (pts[:, 1] + nrm[:, 1] * d).astype(int)
        inside = (qx >= 0) & (qy >= 0) & (qx < W) & (qy < H)
        open_sea &= ~inside | ocean[qy.clip(0, H - 1), qx.clip(0, W - 1)]
    pts, nrm = pts[open_sea], nrm[open_sea]
    tree, left, chains = cKDTree(pts), set(range(len(pts))), []
    reach = 1.6 * step
    while left:
        i = min(left, key=lambda k: sum(j in left for j in tree.query_ball_point(pts[k], reach)))
        chain = [i]
        left.discard(i)
        while cand := [j for j in tree.query_ball_point(pts[chain[-1]], reach) if j in left]:
            j = min(cand, key=lambda j: math.dist(pts[j], pts[chain[-1]]))
            chain.append(j)
            left.discard(j)
        if len(chain) >= 8:
            sm = np.array([nrm[chain[max(0, k - 2):k + 3]].mean(0) for k in range(len(chain))])
            sm /= np.hypot(*sm.T)[:, None]
            chains.append([[round(float(x), 1), round(float(y), 1), round(float(a), 3), round(float(b), 3)] for (x, y), (a, b) in zip(pts[chain], sm)])
    return chains


def _signed_area(ring) -> float:
    return sum(x0 * y1 - x1 * y0 for (x0, y0), (x1, y1) in zip(ring, ring[1:] + ring[:1])) / 2


def _hash01(text: str) -> float:
    return int(hashlib.md5(text.encode()).hexdigest()[:8], 16) / 0xFFFFFFFF


def _frontages(buildings: list[dict], surf, ids, M) -> list[dict]:
    """Each building's street wall as `front` [edge, door bay, garage bay]; houses get a concrete driveway, a letterbox and maybe a front fence plan."""
    H, W = surf.shape
    road = surf == M["asphalt"]
    plots = []
    for b in buildings:
        ring, key = b["ring"], b["_key"]
        best, bestd = -1, 30.0
        for i, (a, d) in enumerate(zip(ring, ring[1:] + ring[:1])):
            L = math.dist(a, d)
            if L < 3:
                continue
            nx, nz, mx, mz = (d[1] - a[1]) / L, -(d[0] - a[0]) / L, (a[0] + d[0]) / 2, (a[1] + d[1]) / 2
            for t in range(1, int(bestd)):
                x, z = int(mx + nx * t), int(mz + nz * t)
                if 0 <= x < W and 0 <= z < H and road[z, x]:
                    best, bestd = i, t
                    break
        if best < 0:
            continue
        a, d = ring[best], ring[(best + 1) % len(ring)]
        L = math.dist(a, d)
        n = max(1, round(L / BAY_M))
        sp = L / n
        house = b["type"] not in SHOP_TYPES and abs(_signed_area(ring)) < 500
        garage, door = -1, -1
        if house and n >= 3:
            garage = 0 if _hash01("g" + key) < 0.5 else n - 2
            door = min(n - 1, 2 + (n > 4)) if garage == 0 else max(0, n - 3 - (n > 4))
        elif house:
            door = n // 2
        b["front"] = [best, door, garage]
        if not house:
            continue
        ux, uz, nx, nz = (d[0] - a[0]) / L, (d[1] - a[1]) / L, (d[1] - a[1]) / L, -(d[0] - a[0]) / L
        at = _frame(a, ux, uz, nx, nz)
        du = ((door if door >= 0 else n // 2) + 0.5) * sp
        # The front boundary: just inside the footpath, found by walking out from the front door.
        line = bestd - 1.0
        for t in np.arange(1.0, bestd, 0.5):
            x, z = (int(v) for v in at(du, t))
            if 0 <= x < W and 0 <= z < H and surf[z, x] in (M["paving"], M["asphalt"]):
                line = t - 0.6
                break
        line = max(line, 1.2)
        plot = {"key": key, "at": at, "L": L, "line": line, "gaps": []}
        if garage >= 0:
            g0, g1 = garage * sp + 0.5, (garage + 2) * sp - 0.5
            plot["gaps"].append((g0 - 0.3, g1 + 0.3))
            for t in np.arange(0, bestd + 0.5, 0.5):
                for u in np.arange(g0, g1, 0.5):
                    x, z = (int(v) for v in at(u, t))
                    if 0 <= x < W and 0 <= z < H and not road[z, x] and ids[z, x] == 0 and surf[z, x] != M["water"]:
                        surf[z, x] = M["concrete"]
            box_u = g1 + 0.6 if door * sp > g1 else g0 - 0.6
        else:
            box_u = (door + 0.5) * sp + 1.2
        plot["gaps"].append((du - 0.7, du + 0.7))
        bx, bz = at(box_u, line)
        if 0 <= bx < W and 0 <= bz < H and not road[int(bz), int(bx)] and ids[int(bz), int(bx)] == 0:
            plot["letterbox"] = {"kind": "letterbox", "x": round(bx, 2), "z": round(bz, 2), "yaw": round(math.atan2(nx, -nz), 3),
                                 "colour": int(_hash01("l" + key) * 4)}
        if _hash01("f" + key) < FRONT_FENCE_SHARE:
            plot["fence"] = "picket_fence" if _hash01("s" + key) < 0.5 else "brick_wall"
        plots.append(plot)
    return plots


def _frame(a, ux, uz, nx, nz):
    return lambda u, t: (a[0] + ux * u + nx * t, a[1] + uz * u + nz * t)


def _front_fences(plots: list[dict], surf, solid, ids, M, chunk: int = 500) -> list[dict]:
    """Low picket fences and brick walls along house fronts, gapped for the driveway and front path, grouped by map chunk."""
    H, W = surf.shape
    groups = {}
    bad = {M["asphalt"], M["concrete"], M["paving"], M["water"]}
    for p in plots:
        if not p.get("fence"):
            continue
        runs, run = [], []
        for u in [*np.arange(-1.0, p["L"] + 1.0, 0.5), p["L"] + 1.0]:
            x, z = p["at"](u, p["line"])
            ok = (0 <= x < W and 0 <= z < H and not any(g0 <= u <= g1 for g0, g1 in p["gaps"])
                  and surf[int(z), int(x)] not in bad and ids[int(z), int(x)] == 0 and solid[int(z), int(x)] == 0)
            if ok:
                run.append((x, z))
            if (not ok or u >= p["L"] + 1.0) and len(run) >= 4:
                runs.append([[round(v, 2) for v in run[0]], [round(v, 2) for v in run[-1]]])
            if not ok:
                run = []
        if not runs:
            continue
        for r in runs:
            for x, z in _densify(r, 0.5):
                if solid[int(z), int(x)] == 0:
                    solid[int(z), int(x)] = FENCE
        x, z = runs[0][0]
        g = groups.setdefault((p["fence"], int(x // chunk), int(z // chunk)), [])
        g += runs
    return [{"kind": kind, "height": 1.0 if kind == "picket_fence" else 0.8, "runs": runs} for (kind, _, _), runs in groups.items()]


def _osm_fences(world: Path, c0: int, r0: int, surf, solid, ids, M) -> list[dict]:
    """Timber fences along OSM fence lines, broken where they would cross a road, building or other solid."""
    H, W = surf.shape
    out = []
    for b in json.loads((world / "barriers.json").read_text()):
        if b["kind"] != "fence":
            continue
        runs = []
        for (ax, az), (bx, bz) in zip(b["points"], b["points"][1:]):
            ax, az, bx, bz = ax - c0, az - r0, bx - c0, bz - r0
            L = math.hypot(bx - ax, bz - az)
            run = []
            for t in [*np.arange(0, L, 0.5), L]:
                x, z = ax + (bx - ax) * t / max(L, 1e-6), az + (bz - az) * t / max(L, 1e-6)
                good = 0 <= x < W and 0 <= z < H and surf[int(z), int(x)] != M["asphalt"] and ids[int(z), int(x)] == 0 and solid[int(z), int(x)] in (0, FENCE)
                if good:
                    run.append((x, z))
                if (not good or t == L) and len(run) >= 4:
                    runs.append([[round(v, 2) for v in run[0]], [round(v, 2) for v in run[-1]]])
                if not good:
                    run = []
        for r in runs:
            for x, z in _densify(r, 0.5):
                if solid[int(z), int(x)] == 0:
                    solid[int(z), int(x)] = FENCE
        if runs:
            out.append({"kind": "timber_fence", "height": 1.5, "runs": runs})
    return out


def _fences(area: Area, c0: int, r0: int, signs: list[dict], surf, solid, ids, M) -> list[dict]:
    """Fences along the side of an OSM area that faces a sign, with an open gate at the middle; marks them solid."""
    path = ROOT / "landmarks.toml"
    specs = _landmarks().get("fence", []) if path.exists() else []
    if not specs:
        return []
    H, W = surf.shape
    els = json.loads((DATA / "osm" / f"{area.name}.json").read_text())["elements"]
    nodes = {e["id"]: e for e in els if e["type"] == "node" and "lat" in e}
    ways = {e["id"]: e for e in els if e["type"] == "way" and "nodes" in e}
    out = []
    for fs in specs:
        way, anchor = ways.get(fs["area_osm_way"]), next((s for s in signs if s["kind"] == fs.get("front_of")), None)
        if not way or not anchor:
            continue
        ring = [(x - c0, y - r0) for x, y in (area.to_grid(nodes[n]["lat"], nodes[n]["lon"]) for n in way["nodes"] if n in nodes)]

        def dist(a, b, p=(anchor["x"], anchor["z"])):
            dx, dy = b[0] - a[0], b[1] - a[1]
            t = max(0.0, min(1.0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy or 1)))
            return math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dy * t)

        a, b = min(zip(ring, ring[1:]), key=lambda e: dist(*e))
        L = math.hypot(b[0] - a[0], b[1] - a[1])
        ux, uy = (b[0] - a[0]) / L, (b[1] - a[1]) / L
        cx, cy = sum(p[0] for p in ring) / len(ring), sum(p[1] for p in ring) / len(ring)
        nx, ny = -uy, ux
        if (cx - a[0]) * nx + (cy - a[1]) * ny < 0:
            nx, ny = -nx, -ny
        inset, gw = fs.get("inset", 1.0), fs.get("gate_width", 4.0)
        mid = L / 2

        def ok(s):
            x, y = a[0] + ux * s + nx * inset, a[1] + uy * s + ny * inset
            if not (0 <= x < W and 0 <= y < H) or abs(s - mid) < gw / 2:
                return False
            return surf[int(y), int(x)] != M["asphalt"] and ids[int(y), int(x)] == 0 and solid[int(y), int(x)] not in (1, 3)

        runs, run = [], []
        for s in np.arange(0, L, 0.5):
            if ok(s):
                run.append(s)
            else:
                if len(run) >= 3:
                    runs.append(run)
                run = []
        if len(run) >= 3:
            runs.append(run)
        pts = lambda s: [round(a[0] + ux * s + nx * inset, 2), round(a[1] + uy * s + ny * inset, 2)]
        for r in runs:
            for s in r:
                x, y = pts(s)
                if solid[int(y), int(x)] == 0:
                    solid[int(y), int(x)] = FENCE
        gx, gy = pts(mid)
        out.append({"kind": fs["kind"], "height": fs.get("height", 1.8), "runs": [[pts(r[0]), pts(r[-1])] for r in runs],
                    "gate": {"x": gx, "z": gy, "along": [round(ux, 4), round(uy, 4)], "inward": [round(nx, 4), round(ny, 4)], "width": gw}})
    return out


def _densify(line, step: float):
    out = []
    for (x0, y0), (x1, y1) in zip(line, line[1:]):
        n = max(1, int(math.hypot(x1 - x0, y1 - y0) / step))
        out += [(x0 + (x1 - x0) * k / n, y0 + (y1 - y0) * k / n) for k in range(n)]
    return out + [tuple(line[-1])] if line else out


def _offset_runs(points, off: float, ok, step: float = 1.0, min_len: int = 6):
    """Points offset sideways from a polyline, split into runs where `ok(x, y)` holds."""
    runs, run = [], []
    for (x0, y0), (x1, y1) in zip(points, points[1:]):
        L = math.hypot(x1 - x0, y1 - y0)
        if L < 0.01:
            continue
        nx, ny = -(y1 - y0) / L, (x1 - x0) / L
        n = max(1, int(L / step))
        for k in range(n + 1):
            t = k / n
            x, y = x0 + (x1 - x0) * t + nx * off, y0 + (y1 - y0) * t + ny * off
            if ok(x, y):
                run.append((x, y))
            else:
                if len(run) >= min_len:
                    runs.append(run)
                run = []
    if len(run) >= min_len:
        runs.append(run)
    return runs


def _footpaths_and_kerbs(roads: list[dict], surf, ids, M):
    H, W = surf.shape
    asphalt = M["asphalt"]

    def cell(x, y):
        cx, cy = int(x), int(y)
        return (cx, cy) if 0 <= cx < W and 0 <= cy < H else None

    def path_ok(x, y):
        c = cell(x, y)
        return c is not None and surf[c[1], c[0]] != asphalt and ids[c[1], c[0]] == 0 and surf[c[1], c[0]] != M["water"]

    footpaths, kerbs = [], []
    for r in roads:
        half = r.get("width_m", 6) / 2
        pts = r["points"]
        if r["type"] != "service":
            for side in (-1, 1):
                footpaths += _offset_runs(pts, side * (half + VERGE_M + FOOTPATH_M / 2), path_ok)
        for side in (-1, 1):
            def kerb_ok(x, y, side=side):
                # A kerb only where the ground just outside is not another road.
                return path_ok(x, y) or (cell(x, y) is not None and surf[int(y), int(x)] != asphalt)
            kerbs += _offset_runs(pts, side * (half + 0.4), kerb_ok, step=1.0, min_len=3)
    return footpaths, kerbs


def _crisp_layer(img: Image.Image, lines, widths, colour, rng, s: float = TEX_PX_PER_M, ox: float = 0, oy: float = 0) -> Image.Image:
    """Paints polylines with hard edges and a little grain over the texture."""
    if not isinstance(widths, list):
        widths = [widths] * len(lines)
    mask = Image.new("L", img.size, 0)
    d = ImageDraw.Draw(mask)
    for line, w in zip(lines, widths):
        pts = [((x - ox) * s, (y - oy) * s) for x, y in line]
        if len(pts) > 1:
            d.line(pts, fill=255, width=max(1, int(round(w * s))), joint="curve")
            r = w * s / 2
            for x, y in (pts[0], pts[-1]):
                d.ellipse((x - r, y - r, x + r, y + r), fill=255)
    base = np.empty((img.size[1], img.size[0], 3), np.float32)
    base[:] = colour
    base += rng.normal(0, 4, base.shape[:2]).astype(np.float32)[..., None]
    layer = Image.fromarray(np.clip(base, 0, 255).astype(np.uint8))
    return Image.composite(layer, img, mask.filter(ImageFilter.GaussianBlur(0.6)))


def _ground_range(height, ring) -> tuple[float, float]:
    """Lowest and highest ground under a footprint, including its outline."""
    H, W = height.shape
    xs, ys = [x for x, _ in ring], [y for _, y in ring]
    x0, y0 = max(int(min(xs)), 0), max(int(min(ys)), 0)
    x1, y1 = min(int(max(xs)) + 2, W), min(int(max(ys)) + 2, H)
    if x1 <= x0 or y1 <= y0:
        g = float(height[min(max(int(ys[0]), 0), H - 1), min(max(int(xs[0]), 0), W - 1)])
        return g, g
    mask = Image.new("L", (x1 - x0, y1 - y0), 0)
    ImageDraw.Draw(mask).polygon([(x - x0, y - y0) for x, y in ring], fill=1, outline=1)
    vals = height[y0:y1, x0:x1][np.asarray(mask, dtype=bool)]
    if vals.size == 0:
        vals = height[y0:y1, x0:x1].ravel()
    return float(vals.min()), float(vals.max())
