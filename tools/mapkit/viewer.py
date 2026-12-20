import functools
import hashlib
import http.server
import json
import shutil
import webbrowser
from pathlib import Path

import numpy as np
from PIL import Image, ImageOps

from .config import DATA, Area

STATIC = Path(__file__).resolve().parent.parent / "viewer"
ROOF_COLOURS = ["#b5543c", "#8e3b2f", "#4a4f57", "#3b3b3b", "#9aa0a6", "#6b5a4e", "#a5674f"]
WALL_COLOURS = ["#e8dcc0", "#f0eee8", "#d8bf8a", "#b0623f", "#c9b8a0", "#b8b8b0", "#9c5a3c"]


def _pick(seed: str, options: list[str]) -> str:
    return options[int(hashlib.md5(seed.encode()).hexdigest(), 16) % len(options)]


def export(area: Area, margin_m: float = 300, min_photos: int = 20) -> Path:
    """Crops the built world around the drive photos into data/viewer/; sessions under min_photos are skipped."""
    world = DATA / "world" / area.name
    out = DATA / "viewer"
    out.mkdir(parents=True, exist_ok=True)
    man = json.loads((world / "world.json").read_text())
    ground = np.asarray(Image.open(world / "terrain.png"), dtype=np.uint16)
    struct = np.asarray(Image.open(world / "structures.png"), dtype=np.uint16)
    surf = np.asarray(Image.open(world / "surface.png"), dtype=np.uint8)
    bids = np.asarray(Image.open(world / "building_ids.png"), dtype=np.uint16)
    caps = json.loads((world / "captures.json").read_text())
    per_session = {}
    for c in caps:
        per_session.setdefault(c["file"].split("/")[1], []).append(c)
    sessions = {s for s, cs in per_session.items() if len(cs) >= min_photos}
    caps = [c for c in caps if c["file"].split("/")[1] in sessions]
    if not caps:
        raise SystemExit("No photos in the world yet: run `mapkit pull` then `mapkit all`")

    v = area.voxel_m
    pad = margin_m / v
    xs, ys = [c["x"] for c in caps], [c["y"] for c in caps]
    x0, y0 = max(int(min(xs) - pad), 0), max(int(min(ys) - pad), 0)
    x1, y1 = min(int(max(xs) + pad) + 1, area.cols), min(int(max(ys) + pad) + 1, area.rows)
    w, h = x1 - x0, y1 - y0
    height = (ground + struct)[y0:y1, x0:x1]
    gcrop = ground[y0:y1, x0:x1]

    # Re-index buildings present in the crop so the viewer gets a compact colour table.
    crop_ids = bids[y0:y1, x0:x1]
    present = np.unique(crop_ids[crop_ids > 0])
    remap = np.zeros(int(bids.max()) + 1, dtype=np.uint16)
    remap[present] = np.arange(1, len(present) + 1, dtype=np.uint16)
    local_ids = remap[crop_ids]
    by_id = {b["id"]: b for b in json.loads((world / "buildings.json").read_text())}
    buildings = [{
        "roof": by_id[int(i)].get("roof_colour") or _pick(f"r{i}", ROOF_COLOURS),
        "wall": by_id[int(i)].get("wall_colour") or _pick(f"w{i}", WALL_COLOURS),
        "type": by_id[int(i)].get("type"), "name": by_id[int(i)].get("name"),
    } for i in present]

    with open(out / "region.bin", "wb") as f:
        f.write(np.ascontiguousarray(height, dtype="<u2").tobytes())
        f.write(np.ascontiguousarray(local_ids, dtype="<u2").tobytes())
        f.write(np.ascontiguousarray(surf[y0:y1, x0:x1], dtype=np.uint8).tobytes())

    photos_dir = out / "photos"
    photos_dir.mkdir(exist_ok=True)
    pins = []
    for c in sorted(caps, key=lambda c: c["time"]):
        src = DATA / c["file"]
        thumb = photos_dir / src.name
        if src.exists() and not thumb.exists():
            with Image.open(src) as im:
                im.draft("RGB", (1024, 1024))
                im = ImageOps.exif_transpose(im)
                im.thumbnail((960, 960))
                im.save(thumb, quality=80)
        lx, ly = c["x"] - x0, c["y"] - y0
        gi = gcrop[min(int(ly), h - 1), min(int(lx), w - 1)]
        pins.append({"x": round(lx, 2), "z": round(ly, 2), "ground": int(gi),
                     "heading": c["heading_deg"], "pitch": c["pitch_deg"], "accuracy": c["accuracy_m"],
                     "time": c["time"], "session": c["file"].split("/")[1], "photo": f"photos/{src.name}"})

    tracks = []
    trk = DATA / "processed" / "tracks.geojson"
    if trk.exists():
        for f in json.loads(trk.read_text())["features"]:
            if f["properties"]["session"] not in sessions:
                continue
            pts = []
            for lon, lat in f["geometry"]["coordinates"]:
                cx, cy = area.to_grid(lat, lon)
                pts.append([round(cx - x0, 1), round(cy - y0, 1)])
            tracks.append({"session": f["properties"]["session"], "points": pts})

    meta = {
        "width": w, "height": h, "offset": [x0, y0], "voxel_size_m": v,
        "elevation_base_m": man["elevation_base_m"], "materials": man["materials"],
        "buildings": buildings, "pins": pins, "tracks": tracks, "attribution": man["attribution"],
    }
    (out / "meta.json").write_text(json.dumps(meta, separators=(",", ":")))
    for f in STATIC.iterdir():
        shutil.copy(f, out / f.name)
    print(f"Viewer data: {w} x {h} m around {len(pins)} photos, {len(buildings)} buildings -> {out}")
    return out


class _Fresh(http.server.SimpleHTTPRequestHandler):
    # Without this Chrome keeps stale modules after an edit.
    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()


def serve(port: int = 8765, open_browser: bool = True, root: Path | None = None, path: str = ""):
    handler = functools.partial(_Fresh, directory=str(root or DATA / "viewer"))
    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", port), handler)
    url = f"http://127.0.0.1:{port}/{path}"
    print(f"Viewer at {url} (Ctrl+C to stop)", flush=True)
    if open_browser:
        webbrowser.open(url)
    httpd.serve_forever()
