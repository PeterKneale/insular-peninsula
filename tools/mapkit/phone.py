import csv
import json
import math
import os
import shutil
import subprocess
from pathlib import Path

from .config import DATA

RAW = DATA / "raw"
PHONE_PHOTOS = "/sdcard/Pictures/MapMaker"
PHONE_LOGS = "/sdcard/Documents/MapMaker"


def _adb() -> str:
    found = shutil.which("adb")
    if found:
        return found
    sdk = Path(os.environ.get("ANDROID_HOME", Path.home() / "Library/Android/sdk"))
    candidate = sdk / "platform-tools/adb"
    if candidate.exists():
        return str(candidate)
    raise SystemExit("adb not found: install Android platform-tools or set ANDROID_HOME")


def _run(*args: str) -> str:
    res = subprocess.run([_adb(), *args], capture_output=True, text=True)
    if res.returncode != 0:
        raise SystemExit(f"adb {' '.join(args)} failed: {res.stderr.strip() or res.stdout.strip()}")
    return res.stdout


def list_sessions() -> list[str]:
    out = _run("shell", f"ls {PHONE_LOGS} 2>/dev/null")
    return sorted(s.strip() for s in out.split() if s.strip())


def pull(only: list[str] | None = None, force: bool = False) -> list[Path]:
    """Copies sessions from the phone into data/raw/<session>/; skips ones already complete."""
    devices = [l for l in _run("devices").splitlines()[1:] if l.strip().endswith("device")]
    if not devices:
        raise SystemExit("No phone found. Plug it in directly (not via a dock) and accept the USB debugging prompt.")
    pulled = []
    for session in list_sessions():
        if only and session not in only:
            continue
        dest = RAW / session
        done = dest / ".complete"
        if done.exists() and not force:
            continue
        (dest / "photos").mkdir(parents=True, exist_ok=True)
        print(f"Pulling {session} ...")
        _run("pull", f"{PHONE_LOGS}/{session}/.", str(dest))
        _run("pull", f"{PHONE_PHOTOS}/{session}/.", str(dest / "photos"))
        done.touch()
        pulled.append(dest)
    return pulled


def _num(s: str):
    return float(s) if s not in ("", None) else None


MOVING_MPS = 1.5


def _wrap(deg: float) -> float:
    return (deg + 180) % 360 - 180


def mount_offset(sdir: Path, rows: list[dict]) -> float:
    """Camera direction relative to travel, from <session>/mount.json; estimated from the compass if absent."""
    cfg = sdir / "mount.json"
    if cfg.exists():
        return float(json.loads(cfg.read_text())["offset_deg"])
    # A car body skews the compass by an amount that depends on heading, so average per travel quadrant.
    quad = {}
    for r in rows:
        b, c, v = _num(r["gps_bearing_deg"]), _num(r["heading_true_deg"]), _num(r["speed_mps"])
        if None not in (b, c, v) and v > MOVING_MPS:
            quad.setdefault(int(b // 90), []).append(math.radians(c - b))
    if not quad:
        return 0.0
    means = [math.atan2(sum(map(math.sin, d)) / len(d), sum(map(math.cos, d)) / len(d)) for d in quad.values()]
    est = math.degrees(math.atan2(sum(map(math.sin, means)), sum(map(math.cos, means))))
    offset = min((0, 90, 180, -90), key=lambda o: abs(_wrap(est - o)))
    cfg.write_text(json.dumps({"offset_deg": offset, "note": "camera direction relative to travel: 0 forward, -90 left window, 90 right window",
                               "estimated_from_compass_deg": round(est, 1)}, indent=2))
    return float(offset)


def camera_headings(rows: list[dict], offset: float) -> list[float | None]:
    """GPS travel direction plus the mount offset; when stopped, the nearest moving direction is reused."""
    travel = [_num(r["gps_bearing_deg"]) if (_num(r["speed_mps"]) or 0) > MOVING_MPS else None for r in rows]
    known = [i for i, b in enumerate(travel) if b is not None]
    if not known:
        return [_num(r["heading_true_deg"]) for r in rows]
    out = []
    for i in range(len(rows)):
        j = min(known, key=lambda k: abs(k - i))
        out.append(round((travel[j] + offset) % 360, 1))
    return out


def index() -> tuple[Path, Path]:
    """Writes data/processed/captures.geojson and tracks.geojson from every pulled session."""
    captures, tracks = [], []
    for sdir in sorted(p for p in RAW.iterdir() if p.is_dir()) if RAW.exists() else []:
        photos_csv, track_csv = sdir / "photos.csv", sdir / "track.csv"
        if photos_csv.exists():
            with open(photos_csv, newline="") as f:
                rows = list(csv.DictReader(f))
            offset = mount_offset(sdir, rows)
            views = camera_headings(rows, offset)
            for r, view in zip(rows, views):
                lat, lon = _num(r["latitude"]), _num(r["longitude"])
                if lat is None or lon is None:
                    continue
                captures.append({
                    "type": "Feature",
                    "geometry": {"type": "Point", "coordinates": [lon, lat]},
                    "properties": {
                        "session": sdir.name,
                        "file": f"raw/{sdir.name}/photos/{r['file']}",
                        "time": r["time_utc"],
                        "altitude_m": _num(r["altitude_m"]),
                        "accuracy_m": _num(r["accuracy_m"]),
                        "heading_deg": view,
                        "compass_heading_deg": _num(r["heading_true_deg"]),
                        "pitch_deg": _num(r["pitch_deg"]),
                        "speed_mps": _num(r["speed_mps"]),
                    },
                })
        if track_csv.exists():
            with open(track_csv, newline="") as f:
                pts = [(_num(r["longitude"]), _num(r["latitude"]), _num(r["accuracy_m"])) for r in csv.DictReader(f)]
            coords = [[lon, lat] for lon, lat, acc in pts if lon is not None and (acc is None or acc <= 30)]
            if len(coords) >= 2:
                tracks.append({
                    "type": "Feature",
                    "geometry": {"type": "LineString", "coordinates": coords},
                    "properties": {"session": sdir.name, "points": len(coords)},
                })
    out = DATA / "processed"
    out.mkdir(parents=True, exist_ok=True)
    cap_path, trk_path = out / "captures.geojson", out / "tracks.geojson"
    cap_path.write_text(json.dumps({"type": "FeatureCollection", "features": captures}))
    trk_path.write_text(json.dumps({"type": "FeatureCollection", "features": tracks}))
    print(f"Indexed {len(captures)} geotagged photos and {len(tracks)} tracks")
    return cap_path, trk_path
