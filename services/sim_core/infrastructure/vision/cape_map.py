"""Hybrid SpaceX dark-theme georeferenced Cape Canaveral Earth map generator.

Combines Option A (CARTO Dark Matter Web Mercator tiles, API-key free) with Option C
(georeferenced SpaceX tactical vector overlay & full offline Florida Space Coast fallback)
centered precisely on SpaceX Landing Zone 1 (LC-13 / LZ-1: 28.4858 N, 80.5444 W).
Both MuJoCo (`interstage_cam`/`belly_cam`) and Three.js (`BoosterViewport3D`) consume
the exact same local (2.4 km) and regional (48 km) textures for 1-to-1 visual alignment.
"""

from __future__ import annotations

import math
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
_MAX_TILE_GRID_SPAN: Final[int] = 9
_USER_AGENT: Final[str] = "BoosterLanding-Sim/0.1 (CapeCanaveral-LZ1-Map)"

# BGR colors matching NASA/SpaceX monochrome graphite-silver Earth + abyssal ocean
# accented strictly by Neon Blue (#1F51FF), Sapphire Blue (#0F52BA), and crisp white callouts.
_OCEAN_BGR: Final[tuple[int, int, int]] = (18, 10, 5)
_RIVER_BGR: Final[tuple[int, int, int]] = (24, 14, 8)
_LAND_MAIN_BGR: Final[tuple[int, int, int]] = (86, 78, 72)
_LAND_CAPE_BGR: Final[tuple[int, int, int]] = (104, 96, 88)
_COAST_SILVER_BGR: Final[tuple[int, int, int]] = (165, 158, 150)
_SAPPHIRE_BGR: Final[tuple[int, int, int]] = (186, 82, 15)
_NEON_BGR: Final[tuple[int, int, int]] = (255, 81, 31)
_ROAD_BGR: Final[tuple[int, int, int]] = (146, 140, 134)
_GRID_BGR: Final[tuple[int, int, int]] = (42, 30, 22)
_TEXT_DIM_BGR: Final[tuple[int, int, int]] = (158, 146, 136)
_TEXT_BRIGHT_BGR: Final[tuple[int, int, int]] = (248, 248, 248)

# Georeferenced Cape Canaveral SFS & Florida Space Coast polygons in (lat_deg, lon_deg)
_CAPE_PENINSULA_POLY: Final[tuple[tuple[float, float], ...]] = (
    (28.695, -80.665),
    (28.645, -80.625),
    (28.608, -80.598),
    (28.578, -80.578),
    (28.555, -80.568),
    (28.525, -80.556),
    (28.500, -80.545),
    (28.489, -80.5405),
    (28.4858, -80.5401),  # Atlantic beach ~415 m East of LZ-1
    (28.478, -80.534),
    (28.466, -80.526),    # Cape Canaveral easternmost tip
    (28.452, -80.532),
    (28.430, -80.555),
    (28.414, -80.585),
    (28.411, -80.605),    # Port Canaveral channel north edge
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

# Cape Canaveral roads & pads (lat, lon)
_ICBM_ROAD_LINE: Final[tuple[tuple[float, float], ...]] = (
    (28.580, -80.588),
    (28.540, -80.572),
    (28.505, -80.556),
    (28.489, -80.550),
    (28.474, -80.546),
    (28.445, -80.558),
    (28.416, -80.592),
)

_LZ1_ACCESS_ROAD_LINE: Final[tuple[tuple[float, float], ...]] = (
    (28.4858, -80.5500),
    (28.4858, -80.5468),
    (28.4858, -80.5444),
)

_LZ2_ACCESS_ROAD_LINE: Final[tuple[tuple[float, float], ...]] = (
    (28.4879, -80.5505),
    (28.4879, -80.5466),
)

_SKID_STRIP_LINE: Final[tuple[tuple[float, float], ...]] = (
    (28.4610, -80.5785),
    (28.4745, -80.5560),
)

_SLF_RUNWAY_LINE: Final[tuple[tuple[float, float], ...]] = (
    (28.5970, -80.6860),
    (28.6330, -80.7030),
)

_SPACE_COAST_SITES: Final[tuple[tuple[str, float, float, bool], ...]] = (
    ("LZ-2", 28.4878, -80.5449, True),
    ("LC-14", 28.4910, -80.5469, True),
    ("LC-40", 28.5620, -80.5772, False),
    ("KSC VAB", 28.5861, -80.6514, False),
    ("LC-39A", 28.6084, -80.6043, False),
    ("LC-39B", 28.6272, -80.6208, False),
    ("SLF RUNWAY", 28.6150, -80.6945, False),
    ("PORT CANAVERAL", 28.4105, -80.6020, False),
)


@dataclass(frozen=True)
class CapeMapArtifacts:
    """Paths and provenance metadata for the generated local and regional Cape Canaveral maps."""

    local_path: Path
    regional_path: Path
    local_source: str
    regional_source: str


def latlon_to_tile_xy(lat_deg: float, lon_deg: float, zoom: int) -> tuple[float, float]:
    """Convert WGS84 `(lat_deg, lon_deg)` to continuous Web Mercator tile coordinates."""
    n = float(2**zoom)
    lat_rad = math.radians(max(-85.05112878, min(85.05112878, lat_deg)))
    x_tile = ((lon_deg + 180.0) / 360.0) * n
    y_tile = (1.0 - math.asinh(math.tan(lat_rad)) / math.pi) * 0.5 * n
    return (x_tile, y_tile)


def meters_per_pixel_mercator(lat_deg: float, zoom: int, tile_px: int = 512) -> float:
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


def _apply_spacex_dark_blue_grade(bgr_image: np.ndarray) -> np.ndarray:
    """Grade real satellite imagery into NASA/SpaceX monochrome silver-graphite + abyssal ocean.

    Darkens ocean and river water pixels to near-black abyssal navy (`#050a14`), while
    preserving crisp high-contrast silver/charcoal satellite terrain details across
    Kennedy Space Center, Merritt Island, and Cape Canaveral.
    """
    b = bgr_image[:, :, 0].astype(np.float32) / 255.0
    g = bgr_image[:, :, 1].astype(np.float32) / 255.0
    r = bgr_image[:, :, 2].astype(np.float32) / 255.0

    # Perceptual luminance + local adaptive contrast (CLAHE) for sharp terrain texture
    luma_u8 = np.clip((0.114 * b + 0.587 * g + 0.299 * r) * 255.0, 0, 255).astype(np.uint8)
    clahe = cv2.createCLAHE(clipLimit=2.2, tileGridSize=(16, 16))
    enhanced_luma = clahe.apply(luma_u8).astype(np.float32) / 255.0

    # Smooth water likelihood mask: ocean/river pixels are dark and cool (blue >= red, low r)
    # Bright concrete/beaches/clouds have high red+green so they remain land/bright silver.
    blue_excess = np.clip((b - r + 0.04) / 0.14, 0.0, 1.0)
    darkness = np.clip((0.40 - np.maximum(r, g)) / 0.22, 0.0, 1.0)
    water_raw = blue_excess * darkness
    water_mask = cv2.GaussianBlur(water_raw, (9, 9), 2.5)

    # Land palette: dark NASA Mission Control charcoal-graphite -> crisp silver highlights
    land_val = np.clip(0.08 + 0.56 * (enhanced_luma**1.05), 0.0, 0.84)
    land_r = land_val * 222.0
    land_g = land_val * 230.0
    land_b = land_val * 244.0

    # Ocean palette: ultra-deep abyssal navy-black with subtle coastal bathymetry
    water_val = np.clip(enhanced_luma * 0.28, 0.0, 1.0)
    water_r = 3.0 + 8.0 * water_val
    water_g = 7.0 + 14.0 * water_val
    water_b = 14.0 + 28.0 * water_val

    out_r = np.clip(land_r * (1.0 - water_mask) + water_r * water_mask, 0.0, 255.0)
    out_g = np.clip(land_g * (1.0 - water_mask) + water_g * water_mask, 0.0, 255.0)
    out_b = np.clip(land_b * (1.0 - water_mask) + water_b * water_mask, 0.0, 255.0)

    return np.stack([out_b, out_g, out_r], axis=-1).astype(np.uint8)


def _fetch_carto_basemap(
    map_config: EarthMapConfig,
    extent_m: float,
    zoom: int,
) -> np.ndarray | None:
    """Download & stitch CARTO Dark Matter tiles centered on `(origin_lat, origin_lon)`."""
    if not map_config.enable_remote_tiles:
        return None

    cx_tile, cy_tile = latlon_to_tile_xy(
        map_config.origin_lat_deg, map_config.origin_lon_deg, zoom
    )
    # Auto-detect tile size (256 px standard Web Mercator / Esri; 512 px for @2x retina tiles)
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

    # Exact sub-tile crop centered on (origin_lat_deg, origin_lon_deg)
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
        interpolation=cv2.INTER_CUBIC,
    )
    return _apply_spacex_dark_blue_grade(resized)


def _render_vector_cape_base(
    map_config: EarthMapConfig,
    extent_m: float,
) -> np.ndarray:
    """Render an offline georeferenced dark-theme Cape Canaveral basemap from WGS84 polygons."""
    size_px = map_config.texture_size_px
    olat = map_config.origin_lat_deg
    olon = map_config.origin_lon_deg
    canvas = np.full((size_px, size_px, 3), _OCEAN_BGR, dtype=np.uint8)

    # Subtle bathymetric gradient toward eastern Atlantic
    grad = np.linspace(1.0, 0.65, size_px, dtype=np.float32)[None, :, None]
    graded: np.ndarray = np.clip(canvas.astype(np.float32) * grad, 0, 255).astype(np.uint8)
    canvas = graded

    # Fill mainland Florida, Merritt Island, barrier island, and Cape Canaveral peninsula
    for poly, fill_bgr in (
        (_MAINLAND_FLORIDA_POLY, _LAND_MAIN_BGR),
        (_MERRITT_ISLAND_POLY, _LAND_MAIN_BGR),
        (_COCOA_BEACH_BARRIER_POLY, _LAND_CAPE_BGR),
        (_CAPE_PENINSULA_POLY, _LAND_CAPE_BGR),
    ):
        pts = _poly_latlon_to_cv2(poly, olat, olon, extent_m, size_px)
        cv2.fillPoly(canvas, [pts], fill_bgr)
        cv2.polylines(canvas, [pts], isClosed=True, color=_COAST_SILVER_BGR, thickness=2)

    # Service roads, Cape Skid Strip & Shuttle Landing Facility runway
    for road, width in (
        (_ICBM_ROAD_LINE, 3),
        (_LZ1_ACCESS_ROAD_LINE, 4),
        (_LZ2_ACCESS_ROAD_LINE, 3),
        (_SKID_STRIP_LINE, 6),
        (_SLF_RUNWAY_LINE, 5),
    ):
        pts = _poly_latlon_to_cv2(road, olat, olon, extent_m, size_px)
        cv2.polylines(canvas, [pts], isClosed=False, color=_ROAD_BGR, thickness=width)

    return canvas


def _draw_spacex_tactical_overlay(
    canvas: np.ndarray,
    map_config: EarthMapConfig,
    extent_m: float,
    is_local: bool,
    draw_vector_coast: bool = False,
) -> np.ndarray:
    """Composite crisp SpaceX telemetry grid, coastal accent, exclusion rings, and pad callouts."""
    size_px = map_config.texture_size_px
    olat = map_config.origin_lat_deg
    olon = map_config.origin_lon_deg
    center = size_px // 2
    ppm = size_px / extent_m

    overlay = canvas.copy()

    # Subtle ENU metric grid (kept very faint so monochrome satellite terrain leads)
    grid_step_m = 400.0 if is_local else 8000.0
    half_m = extent_m * 0.5
    steps = int(half_m // grid_step_m)
    for idx in range(-steps, steps + 1):
        offset_m = idx * grid_step_m
        px_x, _ = _enu_to_pixel(offset_m, 0.0, extent_m, size_px)
        _, px_y = _enu_to_pixel(0.0, offset_m, extent_m, size_px)
        is_axis = idx == 0
        color = _SAPPHIRE_BGR if is_axis else _GRID_BGR
        thick = 1
        cv2.line(overlay, (px_x, 0), (px_x, size_px), color, thick, cv2.LINE_AA)
        cv2.line(overlay, (0, px_y), (size_px, px_y), color, thick, cv2.LINE_AA)

    # Reinforce vector coastline only when using offline procedural polygons
    if draw_vector_coast:
        cape_pts = _poly_latlon_to_cv2(_CAPE_PENINSULA_POLY, olat, olon, extent_m, size_px)
        cv2.polylines(
            overlay,
            [cape_pts],
            isClosed=True,
            color=_COAST_SILVER_BGR,
            thickness=2,
            lineType=cv2.LINE_AA,
        )

    # Concentric NASA/SpaceX LZ-1 range rings (clean Sapphire & Neon Blue)
    ring_radii_m = (80.0, 250.0, 500.0, 900.0) if is_local else (2500.0, 7500.0, 15000.0, 22000.0)
    for r_idx, radius_m in enumerate(ring_radii_m):
        r_px = round(radius_m * ppm)
        ring_color = _NEON_BGR if r_idx == 0 else _SAPPHIRE_BGR
        cv2.circle(overlay, (center, center), r_px, ring_color, thickness=2, lineType=cv2.LINE_AA)
        label = f"{int(radius_m)}M" if radius_m < 1000.0 else f"{radius_m / 1000.0:.1f}KM"
        cv2.putText(
            overlay,
            label,
            (center + r_px + 8, center - 8),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.55,
            _TEXT_DIM_BGR,
            1,
            cv2.LINE_AA,
        )

    # NASA/SpaceX Atlantic Reentry Ground-Track Arcs (Neon Blue + Crisp White thin orbital arcs)
    if not is_local:
        arc_blue_pts = []
        arc_white_pts = []
        for step in range(41):
            t = step / 40.0
            # Reentry approach coming from NE Atlantic curving cleanly into LZ-1 (0, 0)
            e_m = (1.0 - t) * 23500.0
            n_m = (1.0 - t) * 14500.0 + math.sin(t * math.pi) * 4200.0
            arc_blue_pts.append(_enu_to_pixel(e_m, n_m, extent_m, size_px))

            e_w = (1.0 - t) * 23500.0
            n_w = (1.0 - t) * 8500.0 + math.sin(t * math.pi) * 2400.0
            arc_white_pts.append(_enu_to_pixel(e_w, n_w, extent_m, size_px))

        cv2.polylines(
            overlay,
            [np.array(arc_blue_pts, dtype=np.int32)],
            isClosed=False,
            color=_NEON_BGR,
            thickness=4,
            lineType=cv2.LINE_AA,
        )
        cv2.polylines(
            overlay,
            [np.array(arc_white_pts, dtype=np.int32)],
            isClosed=False,
            color=(225, 225, 225),
            thickness=2,
            lineType=cv2.LINE_AA,
        )

    # Blend tactical arcs/rings lightly over crisp monochrome satellite terrain
    out = cv2.addWeighted(overlay, 0.58, canvas, 0.42, 0.0)

    # NASA/SpaceX white double-ring waypoint markers (◉) for Kennedy Space Center landmarks
    for label, lat, lon, local_only in _SPACE_COAST_SITES:
        if is_local and not local_only:
            continue
        if not is_local and local_only:
            continue
        em, nm = latlon_to_local_enu_m(lat, lon, olat, olon)
        if abs(em) > half_m * 0.92 or abs(nm) > half_m * 0.92:
            continue
        px, py = _enu_to_pixel(em, nm, extent_m, size_px)
        if label == "LZ-2" and is_local:
            r_lz2 = max(14, round(30.0 * ppm))
            cv2.circle(out, (px, py), r_lz2, _NEON_BGR, thickness=2, lineType=cv2.LINE_AA)
        else:
            cv2.circle(out, (px, py), 9, (12, 12, 12), thickness=-1)
            cv2.circle(out, (px, py), 8, _TEXT_BRIGHT_BGR, thickness=2, lineType=cv2.LINE_AA)
            cv2.circle(out, (px, py), 3, _TEXT_BRIGHT_BGR, thickness=-1, lineType=cv2.LINE_AA)
        cv2.putText(
            out,
            label,
            (px + 15, py + 5),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.62,
            (10, 10, 10),
            4,
            cv2.LINE_AA,
        )
        cv2.putText(
            out,
            label,
            (px + 15, py + 5),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.62,
            _TEXT_BRIGHT_BGR,
            1,
            cv2.LINE_AA,
        )

    if not is_local:
        # Highlight LC-13 / LZ-1 primary landing hub at center of regional map
        cv2.circle(out, (center, center), 11, (10, 10, 10), thickness=-1)
        cv2.circle(out, (center, center), 10, _TEXT_BRIGHT_BGR, thickness=2, lineType=cv2.LINE_AA)
        cv2.circle(out, (center, center), 4, _NEON_BGR, thickness=-1, lineType=cv2.LINE_AA)
        cv2.putText(
            out,
            "LC-13 / LZ-1",
            (center + 16, center + 6),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.68,
            (8, 8, 8),
            4,
            cv2.LINE_AA,
        )
        cv2.putText(
            out,
            "LC-13 / LZ-1",
            (center + 16, center + 6),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.68,
            _TEXT_BRIGHT_BGR,
            2,
            cv2.LINE_AA,
        )

    # Ocean / site watermarks
    water_e = 750.0 if is_local else 13500.0
    water_n = 260.0 if is_local else 4000.0
    wx, wy = _enu_to_pixel(water_e, water_n, extent_m, size_px)
    cv2.putText(
        out,
        "ATLANTIC OCEAN",
        (max(20, wx - 120), max(40, wy)),
        cv2.FONT_HERSHEY_SIMPLEX,
        0.95 if is_local else 1.2,
        _TEXT_DIM_BGR,
        2,
        cv2.LINE_AA,
    )

    if not is_local:
        bx, by = _enu_to_pixel(-6800.0, 2200.0, extent_m, size_px)
        cv2.putText(
            out,
            "BANANA RIVER",
            (max(20, bx - 100), max(40, by)),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.85,
            _TEXT_DIM_BGR,
            2,
            cv2.LINE_AA,
        )

    # Dark concrete apron pad collar directly beneath the 30 m LZ-1 deck
    if is_local:
        apron_r = max(16, round(32.0 * ppm))
        cv2.circle(out, (center, center), apron_r, (28, 22, 16), thickness=-1)
        cv2.circle(out, (center, center), apron_r, _NEON_BGR, thickness=2, lineType=cv2.LINE_AA)

    return out


def generate_cape_canaveral_layer(
    map_config: EarthMapConfig,
    output_path: Path,
    layer: str,
) -> tuple[Path, str]:
    """Generate a georeferenced SpaceX dark-theme Cape Canaveral PNG (`local` or `regional`)."""
    is_local = layer == "local"
    extent_m = map_config.local_extent_m if is_local else map_config.regional_extent_m
    zoom = map_config.local_zoom if is_local else map_config.regional_zoom

    basemap = _fetch_carto_basemap(map_config, extent_m=extent_m, zoom=zoom)
    if basemap is not None:
        source = "dark_tiles_hybrid"
    else:
        basemap = _render_vector_cape_base(map_config, extent_m=extent_m)
        source = "vector_offline"

    final_img = _draw_spacex_tactical_overlay(
        basemap,
        map_config=map_config,
        extent_m=extent_m,
        is_local=is_local,
        draw_vector_coast=(source == "vector_offline"),
    )
    output_path.parent.mkdir(parents=True, exist_ok=True)
    if not cv2.imwrite(str(output_path), final_img):
        raise RuntimeError(f"Failed to write Cape Canaveral {layer} map to {output_path}")
    return (output_path, source)


def ensure_cape_canaveral_maps(
    map_config: EarthMapConfig,
    artifacts_dir: Path,
    force: bool = False,
) -> CapeMapArtifacts:
    """Ensure local (`2.4 km`) and regional (`48 km`) Cape Canaveral dark maps exist on disk."""
    gen_dir = artifacts_dir / "generated"
    local_path = gen_dir / "cape_canaveral_local.png"
    regional_path = gen_dir / "cape_canaveral_regional.png"

    if force or not local_path.exists():
        _, local_src = generate_cape_canaveral_layer(map_config, local_path, layer="local")
    else:
        local_src = "cached"

    if force or not regional_path.exists():
        _, regional_src = generate_cape_canaveral_layer(
            map_config, regional_path, layer="regional"
        )
    else:
        regional_src = "cached"

    return CapeMapArtifacts(
        local_path=local_path,
        regional_path=regional_path,
        local_source=local_src,
        regional_source=regional_src,
    )
