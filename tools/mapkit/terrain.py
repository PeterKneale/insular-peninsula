import hashlib
import io
import math
from pathlib import Path

import numpy as np
import requests
from PIL import Image

from .config import DATA, Area

LIDAR_DIR = DATA / "elevation"
MGA56 = {7856: "GDA2020", 28356: "GDA94"}
GDA94_TO_2020 = (0.06155, -0.01087, -0.04019, -0.009994e-6, -0.0394924, -0.0327221, -0.0328979)
TILE_URL = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"
ZOOM = 15
SEA_FLOOR_M = -5.0


def _merc_px(lat, lon, z):
    """Global web-mercator pixel coordinates at zoom z (256 px tiles)."""
    n = 256 * 2**z
    x = (np.asarray(lon) + 180.0) / 360.0 * n
    lat_r = np.radians(np.asarray(lat))
    y = (1.0 - np.log(np.tan(lat_r) + 1.0 / np.cos(lat_r)) / math.pi) / 2.0 * n
    return x, y


def _tile(z: int, x: int, y: int) -> np.ndarray:
    path = DATA / "terrain" / "tiles" / f"{z}/{x}/{y}.png"
    if not path.exists():
        r = requests.get(TILE_URL.format(z=z, x=x, y=y), timeout=60)
        r.raise_for_status()
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(r.content)
    rgb = np.asarray(Image.open(io.BytesIO(path.read_bytes())).convert("RGB"), dtype=np.float32)
    return rgb[..., 0] * 256 + rgb[..., 1] + rgb[..., 2] / 256 - 32768


def elevation_grid(area: Area) -> np.ndarray:
    """Ground elevation in metres for every voxel column, shape (rows, cols); row 0 is north."""
    grid = _terrarium_grid(area)
    tifs = _lidar_files()
    if not tifs:
        return _fill_voids(grid)
    key = hashlib.sha1(repr([(p.name, p.stat().st_size) for p, *_ in tifs]).encode()).hexdigest()[:8]
    cached = DATA / "terrain" / f"{area.name}_{area.grid_key}_lidar_{key}.npy"
    if not cached.exists():
        grid = _apply_lidar(area, _fill_voids(grid), tifs)
        np.save(cached, grid)
    return np.load(cached)


def _lidar_files() -> list:
    """MGA zone 56 GeoTIFFs under data/elevation, coarsest and oldest first so finer and newer tiles win."""
    found = []
    for p in sorted(LIDAR_DIR.rglob("*.tif")):
        try:
            t = _open_tif(p).tag_v2
        except OSError:
            continue
        keys = list(t.get(34735) or [])
        geo = {keys[i]: keys[i + 3] for i in range(4, len(keys), 4)}
        if geo.get(3072) == 32767 and geo.get(3074) == 16156:
            cite = str(t.get(34737))
            geo[3072] = 7856 if geo.get(2048) == 7844 or "GDA2020" in cite else 28356 if geo.get(2048) == 4283 or "GDA94" in cite else None
        if geo.get(3072) in MGA56:
            found.append((p, round(t[33550][0], 2), geo[3072]))
    return sorted(found, key=lambda f: (-f[1], f[0].name))


def _open_tif(p: Path):
    Image.MAX_IMAGE_PIXELS = None
    return Image.open(p)


def _apply_lidar(area: Area, grid: np.ndarray, tifs: list) -> np.ndarray:
    v, r = area.voxel_m, area.radius_m
    cx, cy = (np.arange(area.cols) + 0.5) * v, (np.arange(area.rows) + 0.5) * v
    lat, lon = area.proj.to_latlon(*np.meshgrid(cx - r, r - cy))
    grid = grid.copy()
    for p, _, crs in tifs:
        east, north = _mga56(*(_to_gda94(lat, lon) if crs == 28356 else (lat, lon)))
        im = _open_tif(p)
        t = im.tag_v2
        sx, sy = t[33550][:2]
        x0, y0 = t[33922][3:5]
        dem = np.asarray(im, dtype=np.float32)
        fx, fy = (east - x0) / sx - 0.5, (y0 - north) / sy - 0.5
        ix, iy = np.floor(fx).astype(int), np.floor(fy).astype(int)
        inside = (ix >= 0) & (iy >= 0) & (ix < dem.shape[1] - 1) & (iy < dem.shape[0] - 1)
        ix, iy = np.clip(ix, 0, dem.shape[1] - 2), np.clip(iy, 0, dem.shape[0] - 2)
        wx, wy = fx - ix, fy - iy
        q = np.stack([dem[iy, ix], dem[iy, ix + 1], dem[iy + 1, ix], dem[iy + 1, ix + 1]])
        val = (1 - wy) * ((1 - wx) * q[0] + wx * q[1]) + wy * ((1 - wx) * q[2] + wx * q[3])
        ok = inside & (q > -1000).all(axis=0)
        grid[ok] = val[ok]
        print(f"LiDAR {p.name}: {t[33550][0]:.1f} m cells, covers {ok.mean():.0%} of the map")
    return np.maximum(grid, SEA_FLOOR_M).astype(np.float32)


def _to_gda94(lat, lon):
    """GDA2020 to GDA94 by the ICSM 7-parameter transformation, inverted to first order."""
    a, f = 6378137.0, 1 / 298.257222101
    e2 = f * (2 - f)
    phi, lam = np.radians(lat), np.radians(lon)
    n = a / np.sqrt(1 - e2 * np.sin(phi) ** 2)
    x, y, z = n * np.cos(phi) * np.cos(lam), n * np.cos(phi) * np.sin(lam), n * (1 - e2) * np.sin(phi)
    tx, ty, tz, sc, rx, ry, rz = GDA94_TO_2020
    rx, ry, rz = (math.radians(r / 3600) for r in (rx, ry, rz))
    k = 1 - sc
    x, y, z = (-tx + k * (x - rz * y + ry * z), -ty + k * (rz * x + y - rx * z), -tz + k * (-ry * x + rx * y + z))
    lam = np.arctan2(y, x)
    p = np.hypot(x, y)
    phi = np.arctan2(z, p * (1 - e2))
    for _ in range(4):
        n = a / np.sqrt(1 - e2 * np.sin(phi) ** 2)
        phi = np.arctan2(z + e2 * n * np.sin(phi), p)
    return np.degrees(phi), np.degrees(lam)


def _mga56(lat, lon):
    """Lat/lon to MGA zone 56 easting/northing (Krüger series, GRS80)."""
    a, f = 6378137.0, 1 / 298.257222101
    n = f / (2 - f)
    big_a = a / (1 + n) * (1 + n * n / 4 + n**4 / 64)
    al = [n / 2 - 2 * n * n / 3 + 5 * n**3 / 16, 13 * n * n / 48 - 3 * n**3 / 5, 61 * n**3 / 240]
    phi, lam = np.radians(lat), np.radians(lon) - math.radians(153.0)
    e = math.sqrt(f * (2 - f))
    t = np.sinh(np.arctanh(np.sin(phi)) - e * np.arctanh(e * np.sin(phi)))
    xi, eta = np.arctan2(t, np.cos(lam)), np.arctanh(np.sin(lam) / np.sqrt(1 + t * t))
    x = eta + sum(al[j] * np.cos(2 * (j + 1) * xi) * np.sinh(2 * (j + 1) * eta) for j in range(3))
    y = xi + sum(al[j] * np.sin(2 * (j + 1) * xi) * np.cosh(2 * (j + 1) * eta) for j in range(3))
    return 500000.0 + 0.9996 * big_a * x, 10000000.0 + 0.9996 * big_a * y


def _terrarium_grid(area: Area) -> np.ndarray:
    cached = DATA / "terrain" / f"{area.name}_{area.grid_key}_v2.npy"
    if cached.exists():
        return np.maximum(np.load(cached), SEA_FLOOR_M)
    v, r = area.voxel_m, area.radius_m
    lats, _ = area.proj.to_latlon(0.0, r - (np.arange(area.rows) + 0.5) * v)
    _, lons = area.proj.to_latlon((np.arange(area.cols) + 0.5) * v - r, 0.0)
    px, _ = _merc_px(area.center_lat, lons, ZOOM)
    _, py = _merc_px(lats, area.center_lon, ZOOM)

    tx0, tx1 = int(px.min() // 256), int(px.max() // 256) + 1
    ty0, ty1 = int(py.min() // 256), int(py.max() // 256) + 1
    print(f"Fetching {(tx1 - tx0 + 1) * (ty1 - ty0 + 1)} elevation tiles ...")
    mosaic = np.vstack([np.hstack([_tile(ZOOM, tx, ty) for tx in range(tx0, tx1 + 1)]) for ty in range(ty0, ty1 + 1)])

    # Separable bilinear sampling (sample positions are pixel centres).
    fx = px - tx0 * 256 - 0.5
    fy = py - ty0 * 256 - 0.5
    x0 = np.clip(np.floor(fx).astype(int), 0, mosaic.shape[1] - 2)
    y0 = np.clip(np.floor(fy).astype(int), 0, mosaic.shape[0] - 2)
    wx = np.clip(fx - x0, 0, 1)[None, :]
    wy = np.clip(fy - y0, 0, 1)[:, None]
    a = mosaic[np.ix_(y0, x0)]
    b = mosaic[np.ix_(y0, x0 + 1)]
    c = mosaic[np.ix_(y0 + 1, x0)]
    d = mosaic[np.ix_(y0 + 1, x0 + 1)]
    grid = ((1 - wy) * ((1 - wx) * a + wx * b) + wy * ((1 - wx) * c + wx * d)).astype(np.float32)
    # Tiles carry bathymetry (and some bad deep values); a game only needs a shallow sea floor.
    grid = np.maximum(grid, SEA_FLOOR_M)
    cached.parent.mkdir(parents=True, exist_ok=True)
    np.save(cached, grid)
    return grid


def _fill_voids(grid: np.ndarray, block: int = 8) -> np.ndarray:
    """Fills sea-level pits that are not connected to the map edge (data voids) from the ground around them."""
    low = grid <= 0.3
    h, w = grid.shape
    hb, wb = -(-h // block), -(-w // block)
    pad = np.zeros((hb * block, wb * block), bool)
    pad[:h, :w] = low
    small = pad.reshape(hb, block, wb, block).any(axis=(1, 3))
    reach = np.zeros_like(small)
    reach[[0, -1], :] = small[[0, -1], :]
    reach[:, [0, -1]] |= small[:, [0, -1]]
    while True:
        grown = reach.copy()
        grown[1:] |= reach[:-1]; grown[:-1] |= reach[1:]; grown[:, 1:] |= reach[:, :-1]; grown[:, :-1] |= reach[:, 1:]
        grown &= small
        if (grown == reach).all():
            break
        reach = grown
    voids = low & ~np.repeat(np.repeat(reach, block, 0), block, 1)[:h, :w]
    if not voids.any():
        return grid
    grid = grid.copy()
    ok = ~voids
    for r in (4, 16, 64, 256):
        if not voids.any():
            break
        num, den = _box_sum(np.where(ok, grid, 0), r), _box_sum(ok.astype(np.float64), r)
        fill = voids & (den > 0)
        grid[fill] = num[fill] / den[fill]
        ok |= fill
        voids &= ~fill
    return grid


def _box_sum(a: np.ndarray, r: int) -> np.ndarray:
    c = np.pad(a, ((r + 1, r), (r + 1, r))).cumsum(0).cumsum(1)
    n = 2 * r + 1
    return c[n:, n:] - c[:-n, n:] - c[n:, :-n] + c[:-n, :-n]
