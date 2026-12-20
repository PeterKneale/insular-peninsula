import math
import tomllib
from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data"


@dataclass(frozen=True)
class Area:
    name: str
    center_lat: float
    center_lon: float
    radius_m: float
    voxel_m: float
    east_m: float = 0.0  # extra map past the east edge; west and north edges stay put

    @classmethod
    def load(cls, path: Path = ROOT / "area.toml") -> "Area":
        cfg = tomllib.loads(path.read_text())
        local = path.with_name("area.local.toml")
        if local.exists():
            cfg |= {k: v for k, v in tomllib.loads(local.read_text()).items() if k in cls.__dataclass_fields__}
        return cls(**cfg)

    @property
    def proj(self) -> "LocalProjection":
        return LocalProjection(self.center_lat, self.center_lon)

    @property
    def cols(self) -> int:
        return round((2 * self.radius_m + self.east_m) / self.voxel_m)

    @property
    def rows(self) -> int:
        return round(2 * self.radius_m / self.voxel_m)

    @property
    def grid_key(self) -> str:
        """Grid size for cache names; a square grid keeps its old name."""
        return str(self.rows) if self.cols == self.rows else f"{self.cols}x{self.rows}"

    def bbox(self) -> tuple[float, float, float, float]:
        """(south, west, north, east) in degrees."""
        p = self.proj
        s, w = p.to_latlon(-self.radius_m, -self.radius_m)
        n, e = p.to_latlon(self.radius_m + self.east_m, self.radius_m)
        return s, w, n, e

    def to_grid(self, lat, lon):
        """Lat/lon to fractional (col, row); row 0 is the north edge."""
        x, y = self.proj.to_xy(lat, lon)
        return (x + self.radius_m) / self.voxel_m, (self.radius_m - y) / self.voxel_m


class LocalProjection:
    """Tangent-plane metres east (x) and north (y) of a centre; error is centimetres over a few km."""

    def __init__(self, lat0: float, lon0: float):
        self.lat0, self.lon0 = lat0, lon0
        phi = math.radians(lat0)
        self.m_per_deg_lat = 111132.92 - 559.82 * math.cos(2 * phi) + 1.175 * math.cos(4 * phi)
        self.m_per_deg_lon = 111412.84 * math.cos(phi) - 93.5 * math.cos(3 * phi)

    def to_xy(self, lat, lon):
        return (lon - self.lon0) * self.m_per_deg_lon, (lat - self.lat0) * self.m_per_deg_lat

    def to_latlon(self, x, y):
        return self.lat0 + y / self.m_per_deg_lat, self.lon0 + x / self.m_per_deg_lon


def local_settings() -> dict:
    """Private settings kept out of git (area.local.toml)."""
    path = ROOT / "area.local.toml"
    return tomllib.loads(path.read_text()) if path.exists() else {}
