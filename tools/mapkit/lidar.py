import hashlib
from pathlib import Path

import numpy as np

from . import terrain
from .config import DATA, Area

GROUND, LOW_VEG, MID_VEG, HIGH_VEG, BUILDING = 2, 3, 4, 5, 6
NOISE = {7, 18}


def laz_files() -> list[Path]:
    """Point cloud tiles, one per name, newest survey first."""
    seen = {}
    for p in sorted(terrain.LIDAR_DIR.rglob("*.laz")):
        seen.setdefault(p.name, p)
    return sorted(seen.values(), key=lambda p: p.name.split("-")[0], reverse=True)


def _crs(f) -> int:
    for v in f.header.vlrs:
        for k in getattr(v, "geo_keys", []):
            if k.id == 3072:
                return k.value_offset
    return 0


def _to_grid(area: Area, crs: int):
    """Quadratic fit from MGA56 easting/northing to fractional (col, row) on the area grid."""
    r, v = area.radius_m, area.voxel_m
    col, row = np.meshgrid(np.linspace(0, area.cols, 21), np.linspace(0, area.rows, 21))
    lat, lon = area.proj.to_latlon(col * v - r, r - row * v)
    e, n = terrain._mga56(*(terrain._to_gda94(lat, lon) if crs == 28356 else (lat, lon)))
    e0, n0 = float(e.mean()), float(n.mean())
    fit, *_ = np.linalg.lstsq(_terms(e.ravel(), n.ravel(), e0, n0), np.c_[col.ravel(), row.ravel()], rcond=None)
    err = np.abs(_terms(e.ravel(), n.ravel(), e0, n0) @ fit - np.c_[col.ravel(), row.ravel()]).max() * v
    assert err < 0.05, f"point grid fit off by {err:.2f} m"
    return lambda x, y: _terms(x, y, e0, n0) @ fit


def _terms(e, n, e0, n0):
    x, y = (e - e0) / 1000, (n - n0) / 1000
    return np.c_[x, y, np.ones(len(x)), x * x, x * y, y * y]


def point_grids(area: Area) -> dict | None:
    """Per 1 m cell: highest single-return building point, vegetation and any return (AHD metres), building point count and coverage."""
    files = laz_files()
    if not files:
        return None
    key = hashlib.sha1(repr([(p.name, p.stat().st_size) for p in files]).encode()).hexdigest()[:8]
    cached = DATA / "terrain" / f"{area.name}_{area.grid_key}_points2_{key}.npz"
    if cached.exists():
        return dict(np.load(cached))
    import laspy

    cols, rows = area.cols, area.rows
    g = {k: np.full((rows, cols), np.nan, np.float32) for k in ("building", "veg", "top")}
    g["building_n"] = np.zeros((rows, cols), np.uint16)
    g["covered"] = np.zeros((rows, cols), bool)
    for p in files:
        with laspy.open(p) as f:
            to_grid = _to_grid(area, _crs(f))
            mine = np.zeros((rows, cols), bool)
            for pts in f.chunk_iterator(5_000_000):
                cls = np.asarray(pts.classification)
                single = np.asarray(pts.number_of_returns) == 1
                cr = to_grid(np.asarray(pts.x), np.asarray(pts.y))
                ix, iy = cr[:, 0].astype(np.int64), cr[:, 1].astype(np.int64)
                ok = (ix >= 0) & (iy >= 0) & (ix < cols) & (iy < rows) & ~np.isin(cls, list(NOISE))
                if not ok.any():
                    continue
                ix, iy, cls, z = ix[ok], iy[ok], cls[ok], np.asarray(pts.z)[ok].astype(np.float32)
                fresh = ~g["covered"][iy, ix]
                ix, iy, cls, z = ix[fresh], iy[fresh], cls[fresh], z[fresh]
                mine[iy, ix] = True
                _max_into(g["top"], iy, ix, z)
                b = (cls == BUILDING) & (single[ok][fresh])
                _max_into(g["building"], iy[b], ix[b], z[b])
                np.add.at(g["building_n"], (iy[b], ix[b]), 1)
                h = cls == HIGH_VEG
                _max_into(g["veg"], iy[h], ix[h], z[h])
            g["covered"] |= mine
        print(f"Points {p.name}: covers {mine.mean():.0%} of the map")
    cached.parent.mkdir(parents=True, exist_ok=True)
    np.savez_compressed(cached, **g)
    return g


def _max_into(grid: np.ndarray, iy, ix, z):
    flat = np.full(grid.size, -np.inf, np.float32)
    np.maximum.at(flat, iy * grid.shape[1] + ix, z)
    flat = flat.reshape(grid.shape)
    hit = np.isfinite(flat)
    grid[hit] = np.fmax(grid[hit], flat[hit])


def _roof_stats(z: np.ndarray, base_m: float) -> dict:
    ridge, eave = float(np.percentile(z, 95)), float(np.percentile(z, 15))
    return {"height_m": round(ridge - base_m, 1), "roof_m": round(ridge, 2), "eave_m": round(eave, 2),
            **({"roof_shape": "flat"} if ridge - eave < 0.7 else {})}


def _roof_cells(g: dict, elev: np.ndarray):
    """Building cells clear of tree points, and those of them on a smooth surface (roof planes, not canopy)."""
    from scipy import ndimage as ndi

    z = g["building"].astype(np.float64)
    pts = np.isfinite(z) & (g["building_n"] >= 2) & (z - elev > 2.0)
    pts &= ~(ndi.maximum_filter(np.nan_to_num(g["veg"], nan=-99.0), 3) > z - 1.0)
    zf = np.where(pts, z, 0.0)
    near = [np.roll(a, s, ax) for a in (zf, pts) for s in (1, -1) for ax in (0, 1)]
    full = pts & near[4] & near[5] & near[6] & near[7]
    lap = np.where(full, np.abs(4 * zf - near[0] - near[1] - near[2] - near[3]), 0.0)
    rough = ndi.uniform_filter(lap, 3) / np.maximum(ndi.uniform_filter(full.astype(float), 3), 1e-6)
    return pts, full & (rough < 0.5)


def building_heights(buildings: list, ids: np.ndarray, elev: np.ndarray, g: dict) -> int:
    """Roof and eave heights from the building points inside each footprint, kept 1 m in from its edge."""
    from scipy import ndimage as ndi

    inner = ids * ndi.binary_erosion(ids > 0)
    has = _roof_cells(g, elev)[0]
    found = 0
    for b, sl in zip(buildings, ndi.find_objects(ids, max_label=len(buildings))):
        if sl is None:
            continue
        cells = inner[sl] == b["id"]
        if cells.sum() < 4:
            cells = ids[sl] == b["id"]
        z = g["building"][sl][cells & has[sl]]
        if len(z) < 4 or len(z) < 0.3 * cells.sum():
            continue
        b.update(_roof_stats(z, float(elev[sl][ids[sl] == b["id"]].min())), height_source="lidar")
        found += 1
    return found


def _angle(poly) -> float:
    (x0, y0), (x1, y1) = list(poly.minimum_rotated_rectangle.exterior.coords)[:2]
    return np.arctan2(y1 - y0, x1 - x0) % (np.pi / 2)


def _aligned_rect(cells: np.ndarray, angle: float):
    """Rectangle at `angle` over the middle 94% of the cells (x, y) each way, and the share of it they fill."""
    from shapely.geometry import Polygon

    c, sn = np.cos(angle), np.sin(angle)
    u, v = cells @ [c, sn], cells @ [-sn, c]
    (u0, u1), (v0, v1) = np.percentile(u, [3, 97]) + [-0.5, 0.5], np.percentile(v, [3, 97]) + [-0.5, 0.5]
    corners = [(a * c - b * sn, a * sn + b * c) for a, b in ((u0, v0), (u1, v0), (u1, v1), (u0, v1))]
    return Polygon(corners), len(cells) / max((u1 - u0) * (v1 - v0), 1.0)


def _touches(poly, mask: np.ndarray) -> bool:
    from PIL import Image, ImageDraw

    x0, y0, x1, y1 = (int(v) for v in poly.bounds)
    x0, y0 = max(x0 - 1, 0), max(y0 - 1, 0)
    im = Image.new("1", (x1 - x0 + 3, y1 - y0 + 3), 0)
    ImageDraw.Draw(im).polygon([(x - x0, y - y0) for x, y in poly.exterior.coords], fill=1)
    sub = mask[y0:y0 + im.height, x0:x0 + im.width]
    return bool((np.asarray(im, bool)[:sub.shape[0], :sub.shape[1]] & sub).any())


def infer_buildings(ids: np.ndarray, road: np.ndarray, elev: np.ndarray, g: dict, mapped: list, min_m2: int = 20) -> list:
    """Roofs in the point cloud that no map has: outlines in grid (col, row) with heights, squared to their street."""
    from scipy import ndimage as ndi
    from scipy.spatial import cKDTree
    from shapely.geometry import Polygon
    from skimage.measure import find_contours

    polys = [Polygon(b["footprint"][0]) for b in mapped if len(b["footprint"][0]) >= 3]
    polys = [q for q in polys if q.is_valid and q.area > 30]
    tree = cKDTree([q.centroid.coords[0] for q in polys])
    angles = np.array([_angle(q) for q in polys])

    pts, smooth = _roof_cells(g, elev)
    roof = ndi.binary_fill_holes(ndi.binary_opening(ndi.binary_closing(smooth, iterations=2)))
    roof = ndi.binary_dilation(roof, iterations=2) & pts
    taken = (ids > 0) | road
    roof &= ~ndi.binary_dilation(taken, iterations=2)
    roof = ndi.binary_opening(roof, iterations=1)
    lab, _ = ndi.label(roof)
    out = []
    for i, sl in enumerate(ndi.find_objects(lab), 1):
        m = lab[sl] == i
        if m.sum() < min_m2 or not ndi.binary_erosion(m, iterations=1).any():
            continue
        pad = np.pad(m, 1)
        ring = max(find_contours(pad.astype(float), 0.5), key=len)
        poly = Polygon([(c + sl[1].start - 1 + 0.5, r + sl[0].start - 1 + 0.5) for r, c in ring]).buffer(0)
        if poly.is_empty or poly.geom_type != "Polygon":
            continue
        near = tree.query_ball_point(poly.centroid.coords[0], 50)
        if near:
            a = angles[near] * 4
            angle = float(np.arctan2(np.sin(a).mean(), np.cos(a).mean()) / 4)
        else:
            angle = _angle(poly)
        ys, xs = np.nonzero(m)
        rect, fill = _aligned_rect(np.c_[xs + sl[1].start + 0.5, ys + sl[0].start + 0.5], angle)
        shapes = ([rect] if fill > 0.55 else []) + [poly.simplify(0.7)]
        shape = next((q for q in shapes if q.is_valid and not _touches(q, taken)), None)
        if shape is None:
            continue
        z = g["building"][sl][m]
        if len(z) < 4:
            continue
        stats = _roof_stats(z, float(elev[sl][m].min()))
        if stats["height_m"] < 2.2 or (m.sum() < 60 and stats["roof_m"] - np.median(elev[sl][m]) > 10):
            continue
        out.append({"footprint": [[[round(x, 1), round(y, 1)] for x, y in shape.exterior.coords[:-1]]], **stats})
    return out


def find_trees(g: dict, elev: np.ndarray, min_m: float = 3.0) -> np.ndarray:
    """Tree tops in the vegetation canopy: rows of grid x, y, crown radius and height above ground."""
    from scipy import ndimage as ndi
    from scipy.spatial import cKDTree

    chm = np.nan_to_num(g["veg"] - elev, nan=0.0)
    chm[(chm > 45) | (chm < 0)] = 0
    smooth = ndi.gaussian_filter(chm, 1.0)
    ys, xs = np.nonzero((smooth == ndi.maximum_filter(smooth, 5)) & (smooth >= min_m))
    h = np.minimum(ndi.maximum_filter(chm, 3)[ys, xs], 35.0)
    pts = np.c_[xs + 0.5, ys + 0.5]
    # Crowns reach about half way to the next tree top, within what a tree that tall carries.
    gap = cKDTree(pts).query(pts, k=2)[0][:, 1] if len(pts) > 1 else np.full(len(pts), 99.0)
    r = np.clip(np.minimum(gap * 0.6, 0.22 * h + 1.0), 1.2, 7.0)
    return np.c_[pts, r, h]
