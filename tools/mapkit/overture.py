import json
from dataclasses import dataclass
from pathlib import Path

from .config import DATA, Area


@dataclass
class Building:
    rings: list[list[tuple[float, float]]]  # (lat, lon); first ring is outer
    holes: list[list[tuple[float, float]]]
    height_m: float | None
    floors: float | None
    subtype: str | None
    klass: str | None
    roof_shape: str | None
    roof_colour: str | None
    wall_colour: str | None
    sources: list[str]
    gers_id: str


def fetch(area: Area, force: bool = False) -> Path:
    """Downloads Overture building footprints for the area's bounding box (cached as JSON)."""
    out = DATA / "overture" / f"{area.name}_buildings.json"
    if out.exists() and not force:
        print(f"Using cached {out.relative_to(DATA.parent)}")
        return out
    from overturemaps import core
    from shapely import wkb

    s, w, n, e = area.bbox()
    release = core.get_latest_release()
    print(f"Downloading Overture buildings (release {release}) ...")
    reader = core.record_batch_reader("building", bbox=(w, s, e, n), release=release)
    if reader is None:
        raise SystemExit("Overture returned no data for this area")
    rows = []
    for batch in reader:
        for r in batch.to_pylist():
            geom = wkb.loads(r["geometry"])
            polys = list(geom.geoms) if geom.geom_type == "MultiPolygon" else [geom]
            if not polys or polys[0].geom_type != "Polygon":
                continue
            src = sorted({x.get("dataset") for x in (r.get("sources") or []) if x and x.get("dataset")})
            rows.append({
                "id": r.get("id"),
                "rings": [[[round(y, 7), round(x, 7)] for x, y in p.exterior.coords] for p in polys],
                "holes": [[[round(y, 7), round(x, 7)] for x, y in i.coords] for p in polys for i in p.interiors],
                "height": r.get("height"), "floors": r.get("num_floors"),
                "subtype": r.get("subtype"), "class": r.get("class"),
                "roof_shape": r.get("roof_shape"), "roof_colour": r.get("roof_color"),
                "wall_colour": r.get("facade_color"), "sources": src,
            })
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(rows, separators=(",", ":")))
    print(f"Saved {len(rows)} buildings")
    return out


def load(path: Path) -> list[Building]:
    return [Building([[tuple(p) for p in r] for r in b["rings"]], [[tuple(p) for p in h] for h in b["holes"]],
                     b["height"], b["floors"], b["subtype"], b["class"], b["roof_shape"], b["roof_colour"],
                     b["wall_colour"], b["sources"], b["id"])
            for b in json.loads(path.read_text())]
