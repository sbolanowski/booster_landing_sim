"""Unit tests for physically scaled optical plasma edge glow on onboard MuJoCo camera frames."""

from __future__ import annotations

import numpy as np

from sim_core.domain.enums import CameraId
from sim_core.infrastructure.vision.plasma_optics import apply_plasma_edge_glow


def test_plasma_glow_is_noop_below_threshold() -> None:
    """When plasma_index <= 0.03, camera RGB frames must pass through untouched with zero copy."""
    frame = np.full((120, 160, 3), 24, dtype=np.uint8)
    out = apply_plasma_edge_glow(frame, plasma_index=0.0, heat_flux_kwpm2=0.0)
    assert out is frame


def test_plasma_glow_illuminates_interstage_and_belly_perimeters() -> None:
    """Active reentry plasma must brighten perimeter orange-crimson-violet channels on both cams."""
    base = np.full((120, 160, 3), 18, dtype=np.uint8)

    inter = apply_plasma_edge_glow(
        base, plasma_index=0.85, heat_flux_kwpm2=240.0, camera_id=CameraId.INTERSTAGE
    )
    belly = apply_plasma_edge_glow(
        base, plasma_index=0.85, heat_flux_kwpm2=240.0, camera_id=CameraId.BELLY
    )

    assert inter.dtype == np.uint8 and inter.shape == base.shape
    assert belly.dtype == np.uint8 and belly.shape == base.shape

    # Bottom-corner perimeter must glow much brighter in red/orange/violet than center pixels
    inter_corner_r = float(inter[-5:, :10, 0].mean())
    inter_center_r = float(inter[50:70, 70:90, 0].mean())
    assert inter_corner_r > inter_center_r + 80.0

    belly_edge_r = float(belly[:8, :, 0].mean())
    belly_center_r = float(belly[50:70, 70:90, 0].mean())
    assert belly_edge_r > belly_center_r + 40.0
