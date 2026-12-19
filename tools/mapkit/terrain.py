import io
import math
from pathlib import Path

import numpy as np
import requests
from PIL import Image

from .config import DATA, Area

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
    cached = DATA / "terrain" / f"{area.name}_{area.size}_v2.npy"
    if cached.exists():
        return np.load(cached)
    size, v, r = area.size, area.voxel_m, area.radius_m
    centres = (np.arange(size) + 0.5) * v
    lats, _ = area.proj.to_latlon(0.0, r - centres)
    _, lons = area.proj.to_latlon(centres - r, 0.0)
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
