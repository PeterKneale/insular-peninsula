import json
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

from .world import MATERIALS


def render(world_dir: Path, max_px: int = 2000) -> Path:
    """Top-down hillshaded colour map of a built world, with photo positions in red."""
    man = json.loads((world_dir / "world.json").read_text())
    ground = np.asarray(Image.open(world_dir / "terrain.png"), dtype=np.float32)
    struct = np.asarray(Image.open(world_dir / "structures.png"), dtype=np.float32)
    surf = np.asarray(Image.open(world_dir / "surface.png"))
    height = ground + struct

    palette = np.array([[int(c[i:i + 2], 16) for i in (1, 3, 5)] for _, c in MATERIALS], dtype=np.float32)
    rgb = palette[surf]
    roofs = struct > 0
    rgb[roofs] = np.array([205, 120, 95], dtype=np.float32) * (0.75 + 0.25 * np.clip(struct[roofs] / 20, 0, 1))[:, None]

    # Hillshade from the north-west.
    gy, gx = np.gradient(height * 2.0)
    shade = np.clip(0.75 + (-gx + -gy) * 0.08, 0.45, 1.25)
    img = Image.fromarray(np.clip(rgb * shade[..., None], 0, 255).astype(np.uint8))

    caps = json.loads((world_dir / "captures.json").read_text())
    d = ImageDraw.Draw(img)
    for c in caps:
        d.ellipse((c["x"] - 4, c["y"] - 4, c["x"] + 4, c["y"] + 4), fill=(230, 30, 30))

    scale = max_px / max(img.size)
    if scale < 1:
        img = img.resize((round(img.width * scale), round(img.height * scale)), Image.LANCZOS)
    out = world_dir / "preview.png"
    img.save(out)
    print(f"Preview: {out} ({man['counts']['captures']} photos shown in red)")
    return out
