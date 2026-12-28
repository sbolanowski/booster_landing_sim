"""Procedural SpaceX-style circular LZ-1 concrete landing pad texture generator.

Renders a weathered circular concrete landing deck with Sapphire/Neon Blue target rings,
central SpaceX-style `X` bullseye, 4 macro ArUco markers (IDs 0-3) for high/mid-altitude
acquisition, and 4 nested micro ArUco markers (IDs 4-7) around the bullseye for uninterrupted
pose tracking all the way down to 4-leg touchdown.
"""

from __future__ import annotations

from pathlib import Path
from typing import Final

import cv2
import numpy as np

from sim_core.config.models import LandingPadConfig, PadFiducialsConfig

_APRON_BG_RGB: Final[tuple[int, int, int]] = (20, 26, 36)
_CONCRETE_DECK_RGB: Final[tuple[int, int, int]] = (218, 224, 232)
_SAPPHIRE_RING_RGB: Final[tuple[int, int, int]] = (15, 82, 186)
_NEON_BLUE_RGB: Final[tuple[int, int, int]] = (31, 81, 255)
_DARK_SLATE_RGB: Final[tuple[int, int, int]] = (15, 23, 42)
_QUIET_ZONE_RGB: Final[tuple[int, int, int]] = (255, 255, 255)
_QUIET_ZONE_PADDING_RATIO: Final[float] = 0.14
_RGB_CHANNELS: Final[int] = 3

_ARUCO_DICT_MAP: Final[dict[str, int]] = {
    "DICT_4X4_50": cv2.aruco.DICT_4X4_50,
    "DICT_4X4_100": cv2.aruco.DICT_4X4_100,
    "DICT_5X5_50": cv2.aruco.DICT_5X5_50,
    "DICT_6X6_50": cv2.aruco.DICT_6X6_50,
}

_CORNER_QUADRANT_SIGNS: Final[tuple[tuple[float, float], ...]] = (
    (-1.0, -1.0),
    (1.0, -1.0),
    (1.0, 1.0),
    (-1.0, 1.0),
)


def resolve_aruco_dictionary(dictionary_name: str) -> cv2.aruco.Dictionary:
    """Resolve an OpenCV predefined ArUco dictionary from its configured name."""
    dict_id = _ARUCO_DICT_MAP.get(dictionary_name)
    if dict_id is None:
        raise ValueError(f"Unsupported ArUco dictionary: {dictionary_name}")
    return cv2.aruco.getPredefinedDictionary(dict_id)


def _stamp_quadrant_markers(
    canvas: np.ndarray,
    aruco_dict: cv2.aruco.Dictionary,
    marker_ids: tuple[int, ...],
    center_px: int,
    size_px: int,
    offset_ratio: float,
    marker_size_ratio: float,
) -> None:
    """Stamp 4 symmetric ArUco markers with white quiet zones into `canvas`."""
    marker_px = max(36, round(size_px * marker_size_ratio))
    if marker_px % 2 != 0:
        marker_px += 1
    quiet_pad_px = max(6, round(marker_px * _QUIET_ZONE_PADDING_RATIO))
    offset_px = round(size_px * offset_ratio)

    for marker_id, (sx, sy) in zip(marker_ids, _CORNER_QUADRANT_SIGNS, strict=True):
        cx = round(center_px + sx * offset_px)
        cy = round(center_px + sy * offset_px)
        qz_half = marker_px // 2 + quiet_pad_px
        cv2.rectangle(
            canvas,
            (cx - qz_half, cy - qz_half),
            (cx + qz_half, cy + qz_half),
            _QUIET_ZONE_RGB,
            thickness=-1,
        )
        marker_gray = cv2.aruco.generateImageMarker(aruco_dict, marker_id, marker_px)
        marker_rgb = cv2.cvtColor(marker_gray, cv2.COLOR_GRAY2RGB)
        x0 = cx - marker_px // 2
        y0 = cy - marker_px // 2
        canvas[y0 : y0 + marker_px, x0 : x0 + marker_px] = marker_rgb


def generate_lz1_pad_texture(
    pad_config: LandingPadConfig,
    fiducials_config: PadFiducialsConfig,
    output_path: Path,
) -> Path:
    """Render and save a deterministic 2048x2048 circular LZ-1 landing pad PNG texture."""
    size_px = pad_config.texture_size_px
    canvas = np.full((size_px, size_px, _RGB_CHANNELS), _APRON_BG_RGB, dtype=np.uint8)
    center_px = size_px // 2
    half_px = size_px // 2

    # Circular concrete LZ-1 pad surface
    deck_radius_px = round(half_px * 0.97)
    cv2.circle(canvas, (center_px, center_px), deck_radius_px, _CONCRETE_DECK_RGB, thickness=-1)

    stroke_px = max(4, round(size_px * pad_config.ring_stroke_ratio))
    outer_ring_px = round(half_px * pad_config.outer_ring_radius_ratio)
    inner_ring_px = round(half_px * pad_config.inner_ring_radius_ratio)

    # Outer Sapphire Blue perimeter ring + dark slate trim + inner Neon Blue target ring
    cv2.circle(
        canvas, (center_px, center_px), outer_ring_px, _SAPPHIRE_RING_RGB, thickness=stroke_px
    )
    cv2.circle(
        canvas,
        (center_px, center_px),
        deck_radius_px,
        _DARK_SLATE_RGB,
        thickness=max(3, stroke_px // 2),
    )
    cv2.circle(
        canvas,
        (center_px, center_px),
        inner_ring_px,
        _NEON_BLUE_RGB,
        thickness=max(3, round(stroke_px * 0.7)),
    )

    # Central SpaceX-style 'X' landing bullseye (placed cleanly inside the micro marker ring)
    x_half = max(8, round(half_px * pad_config.x_emblem_half_ratio * 0.42))
    x_thick = max(4, round(stroke_px * 0.65))
    cv2.line(
        canvas,
        (center_px - x_half, center_px - x_half),
        (center_px + x_half, center_px + x_half),
        _SAPPHIRE_RING_RGB,
        thickness=x_thick,
    )
    cv2.line(
        canvas,
        (center_px - x_half, center_px + x_half),
        (center_px + x_half, center_px - x_half),
        _NEON_BLUE_RGB,
        thickness=x_thick,
    )

    aruco_dict = resolve_aruco_dictionary(fiducials_config.dictionary_name)

    # Stamp 4 Macro markers (IDs 0-3) and 4 Nested Micro markers (IDs 4-7)
    _stamp_quadrant_markers(
        canvas=canvas,
        aruco_dict=aruco_dict,
        marker_ids=fiducials_config.macro_marker_ids,
        center_px=center_px,
        size_px=size_px,
        offset_ratio=pad_config.macro_marker_offset_ratio,
        marker_size_ratio=pad_config.macro_marker_size_ratio,
    )
    _stamp_quadrant_markers(
        canvas=canvas,
        aruco_dict=aruco_dict,
        marker_ids=fiducials_config.micro_marker_ids,
        center_px=center_px,
        size_px=size_px,
        offset_ratio=pad_config.micro_marker_offset_ratio,
        marker_size_ratio=pad_config.micro_marker_size_ratio,
    )

    output_path.parent.mkdir(parents=True, exist_ok=True)
    canvas_bgr = cv2.cvtColor(canvas, cv2.COLOR_RGB2BGR)
    if not cv2.imwrite(str(output_path), canvas_bgr):
        raise RuntimeError(f"Failed to write LZ-1 landing pad texture to {output_path}")
    return output_path
