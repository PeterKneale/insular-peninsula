import json
import time
from dataclasses import dataclass, field
from pathlib import Path

import requests

from .config import DATA, Area

OVERPASS = ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"]
USER_AGENT = "mapkit/0.1 (voxel map builder)"


def fetch(area: Area, force: bool = False) -> Path:
    """Downloads every OSM node, way and relation in the area's bounding box (cached)."""
    out = DATA / "osm" / f"{area.name}.json"
    if out.exists() and not force:
        print(f"Using cached {out.relative_to(DATA.parent)}")
        return out
    s, w, n, e = area.bbox()
    query = f"[out:json][timeout:300][maxsize:536870912];nwr({s:.6f},{w:.6f},{n:.6f},{e:.6f});out body;>;out skel qt;"
    last = None
    for url in OVERPASS:
        for attempt in range(3):
            try:
                print(f"Downloading OpenStreetMap data from {url.split('/')[2]} ...")
                r = requests.post(url, data={"data": query}, headers={"User-Agent": USER_AGENT}, timeout=360)
                if r.status_code == 200:
                    out.parent.mkdir(parents=True, exist_ok=True)
                    out.write_bytes(r.content)
                    print(f"Saved {len(r.content) / 1e6:.1f} MB")
                    return out
                last = f"HTTP {r.status_code}: {r.text[:200]}"
            except requests.RequestException as ex:
                last = str(ex)
            time.sleep(10 * (attempt + 1))
    raise SystemExit(f"Overpass download failed: {last}")


@dataclass
class Area_:
    tags: dict
    rings: list[list[tuple[float, float]]]  # (lat, lon); first is outer unless roles say otherwise
    holes: list[list[tuple[float, float]]] = field(default_factory=list)
    osm_id: str = ""


@dataclass
class Line:
    tags: dict
    coords: list[tuple[float, float]]
    osm_id: str = ""


@dataclass
class Point:
    tags: dict
    lat: float
    lon: float
    osm_id: str = ""


@dataclass
class Features:
    areas: list[Area_]
    lines: list[Line]
    points: list[Point]


AREA_KEYS = {"building", "landuse", "natural", "leisure", "amenity", "water", "waterway", "place",
             "man_made", "aeroway", "tourism", "parking", "area:highway", "golf", "sport"}
LINEAR_NATURAL = {"coastline", "cliff", "tree_row", "ridge", "arete"}


def _is_area(tags: dict, closed: bool) -> bool:
    if not closed:
        return False
    if tags.get("area") == "yes":
        return True
    if tags.get("area") == "no" or "highway" in tags or "barrier" in tags or "railway" in tags:
        return False
    if tags.get("natural") in LINEAR_NATURAL or tags.get("waterway") in {"river", "stream", "canal", "drain", "ditch"}:
        return False
    return any(k in tags for k in AREA_KEYS)


def _join_rings(ways: list[list[int]]) -> list[list[int]]:
    """Joins way node-lists end to end into closed rings; drops anything that will not close."""
    pending = [w[:] for w in ways if len(w) >= 2]
    rings = []
    while pending:
        ring = pending.pop(0)
        while ring[0] != ring[-1]:
            for i, w in enumerate(pending):
                if w[0] == ring[-1]:
                    ring += w[1:]
                elif w[-1] == ring[-1]:
                    ring += w[-2::-1]
                elif w[-1] == ring[0]:
                    ring = w[:-1] + ring
                elif w[0] == ring[0]:
                    ring = w[::-1][:-1] + ring
                else:
                    continue
                pending.pop(i)
                break
            else:
                break
        if ring[0] == ring[-1] and len(ring) >= 4:
            rings.append(ring)
    return rings


def parse(path: Path) -> Features:
    data = json.loads(path.read_text())
    nodes, ways, rels = {}, {}, []
    for el in data["elements"]:
        t = el["type"]
        # The recursion in the query repeats elements as untagged skeletons; keep the tagged copy.
        if t == "node":
            if el.get("tags") or el["id"] not in nodes:
                nodes[el["id"]] = el
        elif t == "way":
            if el.get("tags") or el["id"] not in ways:
                ways[el["id"]] = el
        elif t == "relation":
            rels.append(el)

    def ll(ids):
        return [(nodes[i]["lat"], nodes[i]["lon"]) for i in ids if i in nodes]

    areas, lines, points = [], [], []
    for rel in rels:
        tags = rel.get("tags", {})
        if tags.get("type") != "multipolygon":
            continue
        outers = [ways[m["ref"]]["nodes"] for m in rel["members"] if m["type"] == "way" and m["ref"] in ways and m.get("role") != "inner"]
        inners = [ways[m["ref"]]["nodes"] for m in rel["members"] if m["type"] == "way" and m["ref"] in ways and m.get("role") == "inner"]
        rings = [ll(r) for r in _join_rings(outers)]
        if rings:
            areas.append(Area_(tags, rings, [ll(r) for r in _join_rings(inners)], f"r{rel['id']}"))

    for wid, w in ways.items():
        tags = w.get("tags")
        if not tags:
            continue
        ids = w["nodes"]
        closed = len(ids) >= 4 and ids[0] == ids[-1]
        if _is_area(tags, closed):
            areas.append(Area_(tags, [ll(ids)], [], f"w{wid}"))
        elif not closed or "highway" in tags or "barrier" in tags or tags.get("natural") in LINEAR_NATURAL:
            lines.append(Line(tags, ll(ids), f"w{wid}"))

    for nid, n in nodes.items():
        if n.get("tags"):
            points.append(Point(n["tags"], n["lat"], n["lon"], f"n{nid}"))
    return Features(areas, lines, points)
