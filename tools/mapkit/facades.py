"""Projects drive photos onto building footprints to sample wall colour, roof colour and height."""
import colorsys
import json
import math
from collections import defaultdict
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageOps

from .config import DATA, Area

F35_DIAG_MM = 43.27
CAMERA_HEIGHT_M = 1.4
WORK_WIDTH = 1020
COLUMN_STEP = 8
MAX_RANGE_M = 45
WALL_BAND_M = (2.0, 3.5)
SKY_DIST = 30
SKY_LEAD_ROWS = 6
SOLID_ROWS = 10  # wires and thin branches are narrower than this
MIN_AGREEING_PHOTOS = 2
MIN_SESSION_PHOTOS = 20


def stable_key(b: dict) -> str:
    return b.get("osm") or f"ov:{b.get('overture')}"


def _focal_35mm(path: Path, default: float = 27.0) -> float:
    with Image.open(path) as im:
        return float(im.getexif().get_ifd(0x8769).get(0xA405) or default)


def _vegetation(rgb: np.ndarray) -> np.ndarray:
    r, g, b = (rgb[..., i] / 255.0 for i in range(3))
    mx, mn = np.maximum(np.maximum(r, g), b), np.minimum(np.minimum(r, g), b)
    sat = np.where(mx > 0, (mx - mn) / np.maximum(mx, 1e-6), 0)
    return (g >= r) & (g >= b - 0.02) & (sat > 0.12) & (mx < 0.9)


class Camera:
    def __init__(self, cap: dict, w: int, h: int, f35: float, ground_m: float):
        self.f = f35 / F35_DIAG_MM * math.hypot(w, h)
        self.cx, self.cy = w / 2, h / 2
        hd, p = math.radians(cap["heading_deg"]), math.radians(cap["pitch_deg"] or 0)
        # World axes: east, north, up.
        self.F = np.array([math.sin(hd) * math.cos(p), math.cos(hd) * math.cos(p), math.sin(p)])
        self.R = np.array([math.cos(hd), -math.sin(hd), 0.0])
        self.U = np.cross(self.R, self.F)
        self.pos = np.array([cap["x"], -cap["y"], ground_m + CAMERA_HEIGHT_M])
        self.tan_p = math.tan(p)

    def ray(self, u: float, v: float) -> np.ndarray:
        return self.R * ((u - self.cx) / self.f) + self.U * ((self.cy - v) / self.f) + self.F

    def horizontal_dir(self, u: float) -> np.ndarray:
        d = self.R * ((u - self.cx) / self.f) - self.U * self.tan_p + self.F
        d[2] = 0
        return d / np.linalg.norm(d)

    def row_of(self, point: np.ndarray) -> float | None:
        rel = point - self.pos
        z = rel @ self.F
        return None if z <= 0.1 else self.cy - self.f * (rel @ self.U) / z


def analyse(area: Area, debug: list[int] | None = None, debug_dir: Path | None = None) -> Path:
    world = DATA / "world" / area.name
    v = area.voxel_m
    ids = np.asarray(Image.open(world / "building_ids.png"), dtype=np.int32)
    ground = np.asarray(Image.open(world / "terrain.png"), dtype=np.float32) * v
    buildings = {b["id"]: b for b in json.loads((world / "buildings.json").read_text())}
    caps = json.loads((world / "captures.json").read_text())
    counts = defaultdict(int)
    for c in caps:
        counts[c["file"].split("/")[1]] += 1
    caps = [c for c in caps if counts[c["file"].split("/")[1]] >= MIN_SESSION_PHOTOS and c["heading_deg"] is not None]
    cols, rows = area.cols, area.rows

    walls, roofs, heights, seen_in = defaultdict(list), defaultdict(list), defaultdict(list), defaultdict(set)
    f35 = None
    for n, cap in enumerate(caps):
        src = DATA / cap["file"]
        if not src.exists():
            continue
        f35 = f35 or _focal_35mm(src)
        with Image.open(src) as im:
            im.draft("RGB", (WORK_WIDTH, WORK_WIDTH))
            im = ImageOps.exif_transpose(im).convert("RGB")
            if im.width > WORK_WIDTH:
                im = im.resize((WORK_WIDTH, round(im.height * WORK_WIDTH / im.width)))
            img = np.asarray(im, dtype=np.float32)
        H, W = img.shape[:2]
        col0, row0 = int(cap["x"]), int(cap["y"])
        if not (0 <= col0 < cols and 0 <= row0 < rows):
            continue
        cam = Camera(cap, W, H, f35, float(ground[row0, col0]))
        top = img[: max(3, H // 25)].reshape(-1, 3)
        sky_ref = np.median(top, axis=0) if top.mean() > 140 else None
        gain = _exposure_gain(img, sky_ref)
        overlay = [] if debug is not None and n in debug else None

        for u in range(COLUMN_STEP // 2, W, COLUMN_STEP):
            d = cam.horizontal_dir(u)
            hit, dist = 0, 0.0
            for t in np.arange(2.0, MAX_RANGE_M, 0.5):
                e, nn = cam.pos[0] + d[0] * t, cam.pos[1] + d[1] * t
                c, r = int(e / v), int(-nn / v)
                if not (0 <= c < cols and 0 <= r < rows):
                    break
                if ids[r, c]:
                    hit, dist = int(ids[r, c]), float(t)
                    break
            if not hit:
                continue
            b = buildings[hit]
            gb = float(ground[r, c])  # ground at the facade the photo sees, not the footprint minimum
            face = np.array([cam.pos[0] + d[0] * dist, cam.pos[1] + d[1] * dist, 0.0])
            lo = cam.row_of(face + [0, 0, gb + WALL_BAND_M[0]])
            hi = cam.row_of(face + [0, 0, gb + WALL_BAND_M[1]])
            if lo is None or hi is None:
                continue
            r0, r1 = max(int(hi), 0), min(int(lo), H)
            key = stable_key(b)
            u0, u1 = max(u - 2, 0), min(u + 3, W)
            if r1 - r0 >= 3:
                px = img[r0:r1, u0:u1].reshape(-1, 3)
                keep = ~_vegetation(px)
                if sky_ref is not None:
                    keep &= np.linalg.norm(px - sky_ref, axis=1) > SKY_DIST
                walls[key].append((n, _usable(px[keep] * gain)))
                seen_in[key].add(n)
            sky_row = None
            if sky_ref is not None:
                colm = np.median(img[:, u0:u1], axis=1)
                not_sky = np.linalg.norm(colm - sky_ref, axis=1) > SKY_DIST
                run = np.convolve(not_sky.astype(int), np.ones(SOLID_ROWS, dtype=int), "valid") == SOLID_ROWS
                first = int(np.argmax(run)) if run.any() else None
                if (first is not None and SKY_LEAD_ROWS <= first < r0
                        and not _vegetation(colm[first:first + 3]).any()):
                    sky_row = first
                    ray = cam.ray(u, first)
                    elev = math.atan2(ray[2], math.hypot(ray[0], ray[1]))
                    est = cam.pos[2] + dist * math.tan(elev) - gb
                    if 2.0 <= est <= 30:
                        heights[key].append((n, est))
                    band_end = min(first + max(4, int(0.25 * (r0 - first))), r0)
                    rp = img[first + 2:band_end, u0:u1].reshape(-1, 3)
                    if len(rp):
                        roofs[key].append((n, _usable(rp[~_vegetation(rp)] * gain)))
            if overlay is not None:
                overlay.append((u, r0, r1, sky_row, hit))
        if overlay is not None and debug_dir:
            _draw_debug(img, overlay, debug_dir / f"facades_{n:03d}.jpg")
        if n % 50 == 0:
            print(f"  {n}/{len(caps)} photos")

    out = {}
    for key in set(walls) | set(heights):
        wall, wall_votes = _vote(walls[key], 30)
        roof, roof_votes = _vote(roofs[key], 20)
        per_photo_h = defaultdict(list)
        for n, est in heights[key]:
            per_photo_h[n].append(est)
        hs = [float(np.median(v)) for v in per_photo_h.values() if len(v) >= 3]
        out[key] = {
            "photos": len(seen_in[key]),
            "wall_colour": wall, "wall_votes": wall_votes,
            "roof_colour": roof, "roof_votes": roof_votes,
            "height_m": round(float(np.median(hs)), 1) if len(hs) >= MIN_AGREEING_PHOTOS else None,
            "height_photos": len(hs),
        }
    path = DATA / "processed" / "facades.json"
    path.write_text(json.dumps(out, indent=1))
    n_wall = sum(1 for o in out.values() if o["wall_colour"])

    n_roof = sum(1 for o in out.values() if o["roof_colour"])
    n_h = sum(1 for o in out.values() if o["height_m"])
    print(f"Facades: {len(out)} buildings seen; wall colour {n_wall}, roof colour {n_roof}, height {n_h} -> {path}")
    return path


def _exposure_gain(img: np.ndarray, sky_ref) -> float:
    """Photos metered on bright sky leave houses dark; lift the lower half so its bright end is ~200."""
    lower = img[img.shape[0] // 2:].reshape(-1, 3)
    if sky_ref is not None:
        lower = lower[np.linalg.norm(lower - sky_ref, axis=1) > SKY_DIST]
    if len(lower) < 100:
        return 1.0
    p95 = float(np.percentile(lower.mean(axis=1), 95))
    return float(np.clip(200.0 / max(p95, 1.0), 1.0, 2.5))


def _usable(px: np.ndarray) -> np.ndarray:
    """Drops near-black pixels (shadows, windows, dark foliage) and clips to 8-bit range."""
    px = np.clip(px, 0, 255)
    return px[px.max(axis=1) > 45]


def _vote(samples, min_px: int):
    """Each photo votes for its dominant colour bin; returns the winning colour if enough photos agree."""
    per_photo = defaultdict(list)
    for n, px in samples:
        per_photo[n].append(px)
    votes = defaultdict(list)
    for px_list in per_photo.values():
        px = np.concatenate(px_list)
        if len(px) >= min_px:
            votes[_bin(_dominant(px))].append(px)
    if not votes:
        return None, 0
    best = max(votes, key=lambda k: len(votes[k]))
    if len(votes[best]) < MIN_AGREEING_PHOTOS:
        return None, len(votes[best])
    return _dominant(np.concatenate(votes[best])), len(votes[best])


def _bin(hex_colour: str) -> int:
    r, g, b = (int(hex_colour[i:i + 2], 16) // 43 for i in (1, 3, 5))
    return r * 36 + g * 6 + b


def _dominant(px: np.ndarray) -> str:
    """Mean colour of the most common coarse colour bin."""
    q = np.clip(px // 43, 0, 5).astype(int)
    bins = q[:, 0] * 36 + q[:, 1] * 6 + q[:, 2]
    top = np.bincount(bins, minlength=216).argmax()
    r, g, b = px[bins == top].mean(axis=0)
    return f"#{int(r):02x}{int(g):02x}{int(b):02x}"


def _draw_debug(img: np.ndarray, overlay, path: Path):
    im = Image.fromarray(img.astype(np.uint8))
    d = ImageDraw.Draw(im)
    for u, r0, r1, sky_row, hit in overlay:
        hue = (hit * 0.618) % 1
        col = tuple(int(255 * x) for x in colorsys.hsv_to_rgb(hue, 0.9, 1))
        d.line((u, r0, u, r1), fill=col, width=3)
        if sky_row is not None:
            d.ellipse((u - 3, sky_row - 3, u + 3, sky_row + 3), outline=(255, 0, 0), width=2)
    path.parent.mkdir(parents=True, exist_ok=True)
    im.save(path, quality=85)
