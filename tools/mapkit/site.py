"""Static website for GitHub Pages: the game plus the public map data (binary layers gzipped)."""
import gzip
import shutil
from pathlib import Path

from .config import DATA, ROOT, Area


def build(area: Area, game: str = "insular_peninsula") -> Path:
    src = DATA / "gamedata" / f"{area.name}_public"
    if not (src / "scene.json").exists():
        raise SystemExit("No public map yet: run `mapkit gamedata --public` first")
    out = DATA / "site"
    shutil.rmtree(out, ignore_errors=True)
    shutil.copytree(ROOT / "games" / game / "src", out / "src")
    html = (ROOT / "games" / game / "index.html").read_text()
    (out / "index.html").write_text(html.replace("<head>", '<head>\n<meta name="gamedata" content="data/">', 1))
    data = out / "data"
    data.mkdir()
    for f in src.iterdir():
        if f.suffix == ".bin":
            with open(f, "rb") as i, gzip.open(data / (f.name + ".gz"), "wb", compresslevel=9) as o:
                shutil.copyfileobj(i, o)
        elif f.is_dir():
            shutil.copytree(f, data / f.name)
        else:
            shutil.copy(f, data / f.name)
    (out / ".nojekyll").write_text("")
    size = sum(p.stat().st_size for p in out.rglob("*") if p.is_file())
    print(f"Site: {size / 1e6:.1f} MB -> {out}")
    return out
