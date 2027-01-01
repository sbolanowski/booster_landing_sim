"""Physically scaled optical reentry plasma edge glow synthesizer for MuJoCo cameras."""

from __future__ import annotations

import numpy as np

from sim_core.domain.enums import CameraId

# Cache normalized (H, W, 3) plasma tint masks per (height, width, camera_id) so runtime
# blending is a single vectorized float32 operation (~0.3 ms on 320x240) with zero allocs
# when plasma_index <= 0.03.
_MASK_CACHE: dict[tuple[int, int, str], np.ndarray] = {}


def _get_plasma_tint_mask(height: int, width: int, camera_id: CameraId) -> np.ndarray:
    """Build or retrieve cached normalized RGB plasma perimeter glow field."""
    key = (height, width, camera_id.value)
    cached = _MASK_CACHE.get(key)
    if cached is not None:
        return cached

    y = np.linspace(-1.0, 1.0, height, dtype=np.float32)[:, None]
    x = np.linspace(-1.0, 1.0, width, dtype=np.float32)[None, :]
    r = np.sqrt(x * x + y * y)

    # Outer ionized bow-shock vignette hugging viewport edges (stronger near bottom where
    # the octaweb shock layer wraps around the interstage / belly optical ports)
    edge = np.clip((r - 0.52) / 0.85, 0.0, 1.0) ** 1.65
    bottom_bias = np.clip((y + 0.15) / 1.15, 0.0, 1.0) ** 1.8

    if camera_id is CameraId.INTERSTAGE:
        # Interstage looks down the fuselage: intense crimson-orange bottom sheath + violet rim
        sheath = np.clip(0.55 * edge + 0.72 * bottom_bias * (0.35 + 0.65 * edge), 0.0, 1.0)
        violet_rim = np.clip((r - 0.78) / 0.62, 0.0, 1.0) ** 1.4
        rgb = np.empty((height, width, 3), dtype=np.float32)
        rgb[:, :, 0] = np.clip(255.0 * sheath + 145.0 * violet_rim, 0.0, 255.0)
        rgb[:, :, 1] = np.clip(110.0 * (sheath ** 1.35) + 28.0 * violet_rim, 0.0, 255.0)
        rgb[:, :, 2] = np.clip(48.0 * (sheath ** 1.8) + 235.0 * violet_rim, 0.0, 255.0)
    else:
        # Belly camera sits near the octaweb: bright orange-white stagnation perimeter bloom
        sheath = np.clip(0.88 * edge + 0.18 * (1.0 - np.clip(r, 0.0, 1.0)), 0.0, 1.0)
        rgb = np.empty((height, width, 3), dtype=np.float32)
        rgb[:, :, 0] = np.clip(255.0 * sheath, 0.0, 255.0)
        rgb[:, :, 1] = np.clip(145.0 * (sheath ** 1.25), 0.0, 255.0)
        rgb[:, :, 2] = np.clip(72.0 * (sheath ** 1.65), 0.0, 255.0)

    _MASK_CACHE[key] = rgb
    return rgb


def apply_plasma_edge_glow(
    rgb_array: np.ndarray,
    plasma_index: float,
    heat_flux_kwpm2: float = 0.0,
    camera_id: CameraId = CameraId.INTERSTAGE,
) -> np.ndarray:
    """Blend physically scaled reentry plasma optical glow onto an RGB uint8 camera frame.

    Returns ``rgb_array`` untouched with zero copy overhead whenever ``plasma_index <= 0.03``.
    """
    if plasma_index <= 0.03:
        return rgb_array

    h, w = rgb_array.shape[:2]
    tint = _get_plasma_tint_mask(h, w, camera_id)
    heat_boost = min(0.22, max(0.0, heat_flux_kwpm2 / 550.0) * 0.22)
    intensity = min(0.82, max(0.0, plasma_index * 0.72 + heat_boost))

    # Additive optical screen bloom: preserves underlying fuselage/Earth contrast while adding
    # intense luminous orange-crimson-violet shock-layer glow along optical edges
    base = rgb_array.astype(np.float32)
    blended = base + tint * intensity * (1.0 - base * (0.45 / 255.0))
    out: np.ndarray = np.clip(blended, 0.0, 255.0).astype(np.uint8)
    return out
