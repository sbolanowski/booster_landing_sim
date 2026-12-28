"""Multi-LOD NASA/SpaceX monochrome satellite Earth & Kennedy Space Center map generator.

Generates four seamless, clean, line-free monochrome satellite layers centered on SpaceX
Landing Zone 1 (LC-13 / LZ-1: 28.4857 N, 80.5428 W):
  1. `local`    (1.8 km x 1.8 km, Web Mercator z=17, ~0.88 m/px): ultra-sharp LZ-1/LZ-2 pads
  2. `mid`      (11 km x 11 km, Web Mercator z=14, ~5.4 m/px): Cape Canaveral headland & port
  3. `regional` (58 km x 58 km, Web Mercator z=12, ~28 m/px): Kennedy Space Center & Space Coast
  4. `globe`    (2048x1024 WGS84 equirectangular full planet Earth, z=3 global satellite mosaic)

All ground textures are strictly free of baked grid lines, fake ground curves, or clipped labels
so LOD transitions and vector 3D range rings render cleanly without visual artifacts.
"""

from __future__ import annotations

import concurrent.futures
import math
import shutil
from dataclasses import dataclass
from pathlib import Path
from typing import Final

import cv2
import httpx
import numpy as np

from sim_core.config.models import EarthMapConfig

_EARTH_EQUATORIAL_CIRCUMFERENCE_M: Final[float] = 40_075_016.68557849
_METERS_PER_DEG_LAT: Final[float] = 111_132.954
_METERS_PER_DEG_LON_EQ: Final[float] = 111_319.491
_HTTP_TIMEOUT_S: Final[float] = 4.0
_MAX_TILE_GRID_SPAN: Final[int] = 12
_USER_AGENT: Final[str] = "BoosterLanding-Sim/0.1 (KSC-Planet-Earth-Map)"
_REPO_SHARED_GENERATED_DIR: Final[Path] = (
    Path(__file__).resolve().parents[4] / "artifacts" / "generated"
)

_OCEAN_BGR: Final[tuple[int, int, int]] = (18, 9, 4)
_LAND_MAIN_BGR: Final[tuple[int, int, int]] = (84, 78, 72)
_LAND_CAPE_BGR: Final[tuple[int, int, int]] = (102, 95, 88)
_COAST_SILVER_BGR: Final[tuple[int, int, int]] = (156, 150, 142)
_ROAD_BGR: Final[tuple[int, int, int]] = (138, 132, 126)
_ICE_BGR: Final[tuple[int, int, int]] = (176, 170, 162)

# Offline vector fallback polygons for Cape Canaveral & Florida Space Coast (lat, lon)
_CAPE_PENINSULA_POLY: Final[tuple[tuple[float, float], ...]] = (
    (28.695, -80.665),
    (28.645, -80.625),
    (28.608, -80.598),
    (28.578, -80.578),
    (28.555, -80.568),
    (28.525, -80.556),
    (28.500, -80.545),
    (28.489, -80.5405),
    (28.4857, -80.5390),
    (28.478, -80.534),
    (28.466, -80.526),
    (28.452, -80.532),
    (28.430, -80.555),
    (28.414, -80.585),
    (28.411, -80.605),
    (28.418, -80.616),
    (28.445, -80.606),
    (28.474, -80.595),
    (28.498, -80.592),
    (28.528, -80.602),
    (28.562, -80.612),
    (28.595, -80.625),
    (28.640, -80.652),
    (28.695, -80.680),
)

_COCOA_BEACH_BARRIER_POLY: Final[tuple[tuple[float, float], ...]] = (
    (28.404, -80.590),
    (28.360, -80.603),
    (28.300, -80.608),
    (28.250, -80.612),
    (28.250, -80.628),
    (28.330, -80.622),
    (28.395, -80.612),
    (28.404, -80.606),
)

_MERRITT_ISLAND_POLY: Final[tuple[tuple[float, float], ...]] = (
    (28.720, -80.760),
    (28.680, -80.690),
    (28.625, -80.655),
    (28.575, -80.640),
    (28.530, -80.635),
    (28.480, -80.638),
    (28.420, -80.642),
    (28.350, -80.655),
    (28.260, -80.665),
    (28.260, -80.710),
    (28.360, -80.715),
    (28.460, -80.720),
    (28.560, -80.745),
    (28.650, -80.785),
    (28.720, -80.800),
)

_MAINLAND_FLORIDA_POLY: Final[tuple[tuple[float, float], ...]] = (
    (28.750, -80.950),
    (28.750, -80.820),
    (28.640, -80.805),
    (28.540, -80.790),
    (28.440, -80.765),
    (28.340, -80.745),
    (28.240, -80.735),
    (28.240, -80.950),
)

_ICBM_ROAD_LINE: Final[tuple[tuple[float, float], ...]] = (
    (28.580, -80.588),
    (28.540, -80.572),
    (28.505, -80.556),
    (28.489, -80.550),
    (28.474, -80.546),
    (28.445, -80.558),
    (28.416, -80.592),
)

# Simplified world continent silhouettes (lat, lon) for offline 3D globe fallback
_WORLD_CONTINENTS_OFFLINE: Final[tuple[tuple[tuple[float, float], ...], ...]] = (
    # North America (with Florida peninsula)
    (
        (70, -165), (71, -130), (62, -95), (55, -60), (44, -66), (35, -75),
        (30, -81), (25, -80.3), (28, -82.8), (30, -89), (26, -97), (19, -96),
        (15, -85), (9, -79), (16, -99), (24, -110), (34, -120), (49, -125), (60, -145),
    ),
    # South America
    (
        (11, -75), (8, -61), (0, -50), (-7, -35), (-23, -43), (-38, -58),
        (-54, -68), (-46, -75), (-18, -71), (-5, -81), (5, -77),
    ),
    # Eurasia
    (
        (36, -9), (44, -9), (48, -4), (58, -5), (62, 5), (71, 28), (73, 80),
        (70, 140), (65, 175), (52, 158), (38, 140), (31, 122), (22, 114),
        (9, 105), (1, 104), (16, 96), (22, 88), (8, 77), (24, 67), (26, 56),
        (13, 45), (30, 33), (32, 35), (37, 26), (41, 15), (37, 10),
    ),
    # Africa
    (
        (36, -6), (37, 10), (32, 32), (12, 51), (-2, 41), (-15, 40), (-26, 33),
        (-35, 20), (-18, 12), (4, 9), (5, -8), (15, -17), (28, -13),
    ),
    # Australia
    (
        (-12, 131), (-12, 142), (-25, 153), (-38, 146), (-35, 136), (-34, 115), (-21, 114),
    ),
    # Greenland
    ((60, -44), (70, -22), (82, -30), (78, -72), (66, -53)),
)


@dataclass(frozen=True)
class CapeMapArtifacts:
    """Paths and provenance metadata for the 5-tier KSC, Florida & spherical Earth maps."""

    local_path: Path
    mid_path: Path
    regional_path: Path
    peninsula_path: Path
    globe_path: Path
    local_source: str
    mid_source: str
    regional_source: str
    peninsula_source: str
    globe_source: str


def latlon_to_tile_xy(lat_deg: float, lon_deg: float, zoom: int) -> tuple[float, float]:
    """Convert WGS84 `(lat_deg, lon_deg)` to continuous Web Mercator tile coordinates."""
    n = float(2**zoom)
    lat_rad = math.radians(max(-85.05112878, min(85.05112878, lat_deg)))
    x_tile = ((lon_deg + 180.0) / 360.0) * n
    y_tile = (1.0 - math.asinh(math.tan(lat_rad)) / math.pi) * 0.5 * n
    return (x_tile, y_tile)


def meters_per_pixel_mercator(lat_deg: float, zoom: int, tile_px: int = 256) -> float:
    """Return ground meters per pixel at `(lat_deg, zoom)` for a Web Mercator tile."""
    cos_lat = math.cos(math.radians(lat_deg))
    return (_EARTH_EQUATORIAL_CIRCUMFERENCE_M * cos_lat) / (float(2**zoom) * float(tile_px))


def latlon_to_local_enu_m(
    lat_deg: float,
    lon_deg: float,
    origin_lat_deg: float,
    origin_lon_deg: float,
) -> tuple[float, float]:
    """Project WGS84 `(lat, lon)` into local World ENU `(east_m, north_m)` relative to `LZ-1`."""
    east_m = (
        (lon_deg - origin_lon_deg)
        * _METERS_PER_DEG_LON_EQ
        * math.cos(math.radians(origin_lat_deg))
    )
    north_m = (lat_deg - origin_lat_deg) * _METERS_PER_DEG_LAT
    return (east_m, north_m)


def _enu_to_pixel(
    east_m: float,
    north_m: float,
    extent_m: float,
    size_px: int,
) -> tuple[int, int]:
    """Convert local ENU `(east_m, north_m)` into image `(px_x, px_y)` with North at top."""
    half = extent_m * 0.5
    px_x = round(((east_m + half) / extent_m) * size_px)
    px_y = round(((half - north_m) / extent_m) * size_px)
    return (px_x, px_y)


def _poly_latlon_to_cv2(
    coords: tuple[tuple[float, float], ...],
    origin_lat: float,
    origin_lon: float,
    extent_m: float,
    size_px: int,
) -> np.ndarray:
    """Convert a `(lat, lon)` sequence into an OpenCV `int32` polyline array."""
    pts = [
        _enu_to_pixel(
            *latlon_to_local_enu_m(lat, lon, origin_lat, origin_lon),
            extent_m=extent_m,
            size_px=size_px,
        )
        for lat, lon in coords
    ]
    return np.array(pts, dtype=np.int32)


def _apply_nasa_monochrome_satellite_grade(bgr_image: np.ndarray) -> np.ndarray:
    """Grade satellite RGB imagery into NASA/SpaceX monochrome charcoal-silver + pure dark ocean.

    Eliminates gray ocean bathymetry and light-gray shallow turquoise reefs (Bahamas / Florida
    shoals / Banana River) by classifying both deep navy and bright cyan-teal water pixels in
    HSV+RGB space and rendering all water as uniform abyssal dark navy (`#040914`), while
    preserving crisp high-contrast silver-graphite satellite detail across land masses.
    """
    b = bgr_image[:, :, 0].astype(np.float32) / 255.0
    g = bgr_image[:, :, 1].astype(np.float32) / 255.0
    r = bgr_image[:, :, 2].astype(np.float32) / 255.0

    hsv = cv2.cvtColor(bgr_image, cv2.COLOR_BGR2HSV)
    hue = hsv[:, :, 0].astype(np.float32)  # OpenCV hue: 0..179 (cyan~90, blue~115)
    sat = hsv[:, :, 1].astype(np.float32) / 255.0
    val = hsv[:, :, 2].astype(np.float32) / 255.0

    # 1. Shallow turquoise/cyan coastal water & reefs (e.g., Bahamas Bank, Florida coast)
    is_cyan_blue_hue = np.clip((hue - 78.0) / 8.0, 0.0, 1.0) * np.clip(
        (142.0 - hue) / 8.0, 0.0, 1.0
    )
    shallow_water = (
        is_cyan_blue_hue
        * np.clip((sat - 0.12) / 0.14, 0.0, 1.0)
        * np.clip((b - r - 0.015) / 0.055, 0.0, 1.0)
    )

    # 2. Deep ocean, offshore Atlantic bathymetry, and dark inland rivers/lagoons
    deep_water = (
        np.clip((0.36 - r) / 0.16, 0.0, 1.0)
        * np.clip((b - r + 0.025) / 0.065, 0.0, 1.0)
        * np.clip((0.44 - val) / 0.18, 0.0, 1.0)
    )

    # 3. Very dark low-red blue-tinted river/ocean pixels (Banana River / Indian River)
    dark_river = np.clip((0.18 - r) / 0.08, 0.0, 1.0) * np.clip(
        (b + 0.015 - r) / 0.04, 0.0, 1.0
    )

    water_raw = np.clip(np.maximum(np.maximum(shallow_water, deep_water), dark_river), 0.0, 1.0)
    # Clean morphological close to fill tiny wave sparkles inside water, then smooth edge feather
    water_u8 = (water_raw * 255.0).astype(np.uint8)
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))
    water_clean = cv2.morphologyEx(water_u8, cv2.MORPH_CLOSE, kernel).astype(np.float32) / 255.0
    water_mask = cv2.GaussianBlur(water_clean, (5, 5), 1.2)

    # Land monochrome grading (apply mild CLAHE to land only — NEVER amplify ocean bathymetry!)
    luma_f = 0.114 * b + 0.587 * g + 0.299 * r
    luma_u8 = np.clip(luma_f * 255.0, 0, 255).astype(np.uint8)
    clahe = cv2.createCLAHE(clipLimit=1.8, tileGridSize=(16, 16))
    enhanced_luma = clahe.apply(luma_u8).astype(np.float32) / 255.0
    blended_luma = 0.55 * luma_f + 0.45 * enhanced_luma

    land_val = np.clip(0.09 + 0.62 * (blended_luma**0.95), 0.0, 0.88)
    land_r = land_val * 222.0
    land_g = land_val * 230.0
    land_b = land_val * 242.0

    # Uniform silky abyssal dark navy ocean (#040914) so all LOD tiers blend seamlessly
    water_r = 4.0 + 3.0 * luma_f
    water_g = 9.0 + 5.0 * luma_f
    water_b = 20.0 + 10.0 * luma_f

    out_r = np.clip(land_r * (1.0 - water_mask) + water_r * water_mask, 0.0, 255.0)
    out_g = np.clip(land_g * (1.0 - water_mask) + water_g * water_mask, 0.0, 255.0)
    out_b = np.clip(land_b * (1.0 - water_mask) + water_b * water_mask, 0.0, 255.0)

    return np.stack([out_b, out_g, out_r], axis=-1).astype(np.uint8)


def _fetch_satellite_patch(
    map_config: EarthMapConfig,
    extent_m: float,
    zoom: int,
) -> np.ndarray | None:
    """Download & stitch Esri World Imagery tiles centered on `(origin_lat, origin_lon)`."""
    if not map_config.enable_remote_tiles:
        return None

    cx_tile, cy_tile = latlon_to_tile_xy(
        map_config.origin_lat_deg, map_config.origin_lon_deg, zoom
    )
    tile_px = 512 if "@2x" in map_config.tile_url_template else 256
    mpp = meters_per_pixel_mercator(map_config.origin_lat_deg, zoom, tile_px=tile_px)
    half_crop_px = (extent_m * 0.5) / mpp

    center_px_x = cx_tile * tile_px
    center_px_y = cy_tile * tile_px
    min_tx = math.floor((center_px_x - half_crop_px) / tile_px)
    max_tx = math.floor((center_px_x + half_crop_px) / tile_px)
    min_ty = math.floor((center_px_y - half_crop_px) / tile_px)
    max_ty = math.floor((center_px_y + half_crop_px) / tile_px)

    cols = max_tx - min_tx + 1
    rows = max_ty - min_ty + 1
    if cols > _MAX_TILE_GRID_SPAN or rows > _MAX_TILE_GRID_SPAN:
        return None

    stitched = np.full((rows * tile_px, cols * tile_px, 3), _OCEAN_BGR, dtype=np.uint8)
    n_tiles = 2**zoom
    downloaded = 0

    try:
        with httpx.Client(
            timeout=_HTTP_TIMEOUT_S,
            headers={"User-Agent": _USER_AGENT},
            follow_redirects=True,
        ) as client:
            for ty in range(min_ty, max_ty + 1):
                if ty < 0 or ty >= n_tiles:
                    continue
                for tx in range(min_tx, max_tx + 1):
                    wrapped_tx = tx % n_tiles
                    url = map_config.tile_url_template.format(z=zoom, x=wrapped_tx, y=ty)
                    resp = client.get(url)
                    if resp.status_code != 200 or len(resp.content) < 200:
                        continue
                    arr = np.frombuffer(resp.content, dtype=np.uint8)
                    tile_img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
                    if tile_img is None:
                        continue
                    if tile_img.shape[0] != tile_px or tile_img.shape[1] != tile_px:
                        tile_img = cv2.resize(
                            tile_img, (tile_px, tile_px), interpolation=cv2.INTER_AREA
                        )
                    oy = (ty - min_ty) * tile_px
                    ox = (tx - min_tx) * tile_px
                    stitched[oy : oy + tile_px, ox : ox + tile_px] = tile_img
                    downloaded += 1
    except httpx.HTTPError:
        return None

    if downloaded < max(1, (cols * rows) // 2):
        return None

    rel_cx = center_px_x - min_tx * tile_px
    rel_cy = center_px_y - min_ty * tile_px
    x0 = max(0, round(rel_cx - half_crop_px))
    y0 = max(0, round(rel_cy - half_crop_px))
    x1 = min(stitched.shape[1], round(rel_cx + half_crop_px))
    y1 = min(stitched.shape[0], round(rel_cy + half_crop_px))
    if x1 - x0 < 32 or y1 - y0 < 32:
        return None

    cropped = stitched[y0:y1, x0:x1]
    resized = cv2.resize(
        cropped,
        (map_config.texture_size_px, map_config.texture_size_px),
        interpolation=cv2.INTER_LANCZOS4,
    )
    return _apply_nasa_monochrome_satellite_grade(resized)


def _render_vector_cape_base(
    map_config: EarthMapConfig,
    extent_m: float,
) -> np.ndarray:
    """Render an offline line-free monochrome Cape Canaveral terrain basemap."""
    size_px = map_config.texture_size_px
    olat = map_config.origin_lat_deg
    olon = map_config.origin_lon_deg
    canvas = np.full((size_px, size_px, 3), _OCEAN_BGR, dtype=np.uint8)

    for poly, fill_bgr in (
        (_MAINLAND_FLORIDA_POLY, _LAND_MAIN_BGR),
        (_MERRITT_ISLAND_POLY, _LAND_MAIN_BGR),
        (_COCOA_BEACH_BARRIER_POLY, _LAND_CAPE_BGR),
        (_CAPE_PENINSULA_POLY, _LAND_CAPE_BGR),
    ):
        pts = _poly_latlon_to_cv2(poly, olat, olon, extent_m, size_px)
        cv2.fillPoly(canvas, [pts], fill_bgr)
        cv2.polylines(canvas, [pts], isClosed=True, color=_COAST_SILVER_BGR, thickness=2)

    pts_road = _poly_latlon_to_cv2(_ICBM_ROAD_LINE, olat, olon, extent_m, size_px)
    cv2.polylines(canvas, [pts_road], isClosed=False, color=_ROAD_BGR, thickness=2)
    return canvas


def _fetch_equirectangular_globe(map_config: EarthMapConfig) -> np.ndarray | None:
    """Fetch full-planet Web Mercator tiles at `globe_zoom` and reproject to equirectangular."""
    if not map_config.enable_remote_tiles:
        return None

    zoom = map_config.globe_zoom
    n_tiles = 2**zoom
    tile_px = 512 if "@2x" in map_config.tile_url_template else 256
    merc_size = n_tiles * tile_px
    stitched = np.full((merc_size, merc_size, 3), _OCEAN_BGR, dtype=np.uint8)
    downloaded = 0

    def _download_one(
        client: httpx.Client, tx: int, ty: int
    ) -> tuple[int, int, np.ndarray | None]:
        url = map_config.tile_url_template.format(z=zoom, x=tx, y=ty)
        try:
            resp = client.get(url)
            if resp.status_code != 200 or len(resp.content) < 200:
                return (tx, ty, None)
            arr = np.frombuffer(resp.content, dtype=np.uint8)
            tile_img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
            if tile_img is None:
                return (tx, ty, None)
            if tile_img.shape[0] != tile_px or tile_img.shape[1] != tile_px:
                tile_img = cv2.resize(tile_img, (tile_px, tile_px), interpolation=cv2.INTER_AREA)
            return (tx, ty, tile_img)
        except httpx.HTTPError:
            return (tx, ty, None)

    coords = [(tx, ty) for ty in range(n_tiles) for tx in range(n_tiles)]
    with (
        httpx.Client(
            timeout=_HTTP_TIMEOUT_S,
            headers={"User-Agent": _USER_AGENT},
            follow_redirects=True,
        ) as client,
        concurrent.futures.ThreadPoolExecutor(max_workers=12) as pool,
    ):
        futures = [pool.submit(_download_one, client, tx, ty) for tx, ty in coords]
        for fut in concurrent.futures.as_completed(futures):
            tx, ty, tile_img = fut.result()
            if tile_img is not None:
                oy = ty * tile_px
                ox = tx * tile_px
                stitched[oy : oy + tile_px, ox : ox + tile_px] = tile_img
                downloaded += 1

    if downloaded < (n_tiles * n_tiles) // 2:
        return None

    graded_merc = _apply_nasa_monochrome_satellite_grade(stitched)

    # Reproject Web Mercator square [±85.0511°] to sharp 4096x2048 WGS84 Equirectangular
    eq_w = min(4096, max(2048, map_config.texture_size_px * 2))
    eq_h = eq_w // 2

    xs = (np.arange(eq_w, dtype=np.float32) + 0.5) / eq_w * (merc_size - 1)
    lats_rad = (0.5 - (np.arange(eq_h, dtype=np.float32) + 0.5) / eq_h) * math.pi
    max_merc_rad = math.radians(85.05112878)
    clamped_lats = np.clip(lats_rad, -max_merc_rad, max_merc_rad)
    ys = (1.0 - np.arcsinh(np.tan(clamped_lats)) / math.pi) * 0.5 * (merc_size - 1)

    map_x, map_y = np.meshgrid(xs, ys.astype(np.float32))
    equirect: np.ndarray = cv2.remap(
        graded_merc,
        map_x,
        map_y,
        interpolation=cv2.INTER_LINEAR,
        borderMode=cv2.BORDER_WRAP,
    )

    # Clean polar caps beyond ±85.05°
    north_cap_rows = round(((90.0 - 85.05) / 180.0) * eq_h)
    if north_cap_rows > 0:
        equirect[:north_cap_rows, :] = _OCEAN_BGR
        equirect[-north_cap_rows:, :] = _ICE_BGR

    return equirect


def _render_offline_equirectangular_globe(map_config: EarthMapConfig) -> np.ndarray:
    """Render an offline WGS84 equirectangular monochrome world map for 3D Earth sphere."""
    eq_w = map_config.texture_size_px
    eq_h = max(256, eq_w // 2)
    canvas = np.full((eq_h, eq_w, 3), _OCEAN_BGR, dtype=np.uint8)

    for poly in _WORLD_CONTINENTS_OFFLINE:
        pts = np.array(
            [
                (
                    round(((lon + 180.0) / 360.0) * eq_w),
                    round(((90.0 - lat) / 180.0) * eq_h),
                )
                for lat, lon in poly
            ],
            dtype=np.int32,
        )
        cv2.fillPoly(canvas, [pts], _LAND_MAIN_BGR)
        cv2.polylines(canvas, [pts], isClosed=True, color=_COAST_SILVER_BGR, thickness=2)

    # Antarctica south polar ice shelf
    ant_y = round(((90.0 - (-72.0)) / 180.0) * eq_h)
    canvas[ant_y:, :] = _ICE_BGR
    return canvas


def generate_cape_canaveral_layer(
    map_config: EarthMapConfig,
    output_path: Path,
    layer: str,
) -> tuple[Path, str]:
    """Generate one line-free monochrome satellite layer (`local`, `mid`, `regional`, `globe`)."""
    output_path.parent.mkdir(parents=True, exist_ok=True)

    if layer == "globe":
        globe_img = _fetch_equirectangular_globe(map_config)
        if globe_img is not None:
            source = "satellite_equirect_globe"
        else:
            globe_img = _render_offline_equirectangular_globe(map_config)
            source = "vector_offline_globe"
        if not cv2.imwrite(str(output_path), globe_img):
            raise RuntimeError(f"Failed to write Earth globe map to {output_path}")
        return (output_path, source)

    if layer == "local":
        extent_m, zoom = map_config.local_extent_m, map_config.local_zoom
    elif layer == "mid":
        extent_m, zoom = map_config.mid_extent_m, map_config.mid_zoom
    elif layer == "regional":
        extent_m, zoom = map_config.regional_extent_m, map_config.regional_zoom
    elif layer == "peninsula":
        extent_m, zoom = map_config.peninsula_extent_m, map_config.peninsula_zoom
    else:
        raise ValueError(f"Unsupported Cape Canaveral map layer: {layer}")

    patch_img = _fetch_satellite_patch(map_config, extent_m=extent_m, zoom=zoom)
    if patch_img is not None:
        source = "satellite_monochrome"
    else:
        patch_img = _render_vector_cape_base(map_config, extent_m=extent_m)
        source = "vector_offline"

    if not cv2.imwrite(str(output_path), patch_img):
        raise RuntimeError(f"Failed to write Cape Canaveral '{layer}' map to {output_path}")
    return (output_path, source)


def ensure_cape_canaveral_maps(
    map_config: EarthMapConfig,
    artifacts_dir: Path,
    force: bool = False,
) -> CapeMapArtifacts:
    """Ensure `local`, `mid`, `regional`, and `globe` Earth textures exist on disk."""
    gen_dir = artifacts_dir / "generated"
    gen_dir.mkdir(parents=True, exist_ok=True)

    paths: dict[str, Path] = {
        layer: gen_dir / f"cape_canaveral_{layer}.png"
        for layer in ("local", "mid", "regional", "peninsula", "globe")
    }
    sources: dict[str, str] = {}

    for layer, target_path in paths.items():
        if not force and target_path.exists():
            sources[layer] = "cached"
            continue

        shared_candidate = _REPO_SHARED_GENERATED_DIR / f"cape_canaveral_{layer}.png"
        if (
            not force
            and map_config.enable_remote_tiles
            and shared_candidate.exists()
            and shared_candidate.resolve() != target_path.resolve()
        ):
            shutil.copy2(shared_candidate, target_path)
            sources[layer] = "shared_cache"
            continue

        _, src = generate_cape_canaveral_layer(map_config, target_path, layer=layer)
        sources[layer] = src

    return CapeMapArtifacts(
        local_path=paths["local"],
        mid_path=paths["mid"],
        regional_path=paths["regional"],
        peninsula_path=paths["peninsula"],
        globe_path=paths["globe"],
        local_source=sources["local"],
        mid_source=sources["mid"],
        regional_source=sources["regional"],
        peninsula_source=sources["peninsula"],
        globe_source=sources["globe"],
    )
