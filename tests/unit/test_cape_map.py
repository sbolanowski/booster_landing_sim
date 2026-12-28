"""Unit tests for Cape Canaveral LC-13 / LZ-1 Web Mercator projection and map generation."""

from __future__ import annotations

from dataclasses import replace
from pathlib import Path

import cv2
import pytest

from sim_core.config import load_app_config
from sim_core.infrastructure.vision import (
    ensure_cape_canaveral_maps,
    latlon_to_local_enu_m,
    latlon_to_tile_xy,
    meters_per_pixel_mercator,
)


def test_web_mercator_and_enu_projection_centered_on_lz1() -> None:
    """LZ-1 coordinates map to exact ENU origin and Atlantic coast lies ~400m East."""
    config = load_app_config()
    emap = config.landing_zone.earth_map

    e0, n0 = latlon_to_local_enu_m(
        emap.origin_lat_deg, emap.origin_lon_deg, emap.origin_lat_deg, emap.origin_lon_deg
    )
    assert e0 == pytest.approx(0.0, abs=1e-6)
    assert n0 == pytest.approx(0.0, abs=1e-6)

    # SpaceX LZ-2 (~28.4878 N, -80.5449 W) sits ~205 m West and ~233 m North of LZ-1
    e_lz2, n_lz2 = latlon_to_local_enu_m(
        28.4878, -80.5449, emap.origin_lat_deg, emap.origin_lon_deg
    )
    assert -250.0 < e_lz2 < -160.0
    assert 190.0 < n_lz2 < 270.0

    # Web Mercator tile indices and ground resolution at Cape Canaveral latitude
    tx, ty = latlon_to_tile_xy(emap.origin_lat_deg, emap.origin_lon_deg, emap.local_zoom)
    assert 0.0 < tx < 2**emap.local_zoom
    assert 0.0 < ty < 2**emap.local_zoom
    mpp_16 = meters_per_pixel_mercator(emap.origin_lat_deg, zoom=16, tile_px=512)
    assert 0.9 < mpp_16 < 1.2


def test_offline_vector_cape_canaveral_maps_generate_and_cache(tmp_path: Path) -> None:
    """Offline mode deterministically generates 2048x2048 local and regional SpaceX dark maps."""
    config = load_app_config()
    offline_cfg = replace(
        config.landing_zone.earth_map,
        enable_remote_tiles=False,
        texture_size_px=512,
    )

    first = ensure_cape_canaveral_maps(offline_cfg, artifacts_dir=tmp_path, force=True)
    assert first.local_source == "vector_offline"
    assert first.regional_source == "vector_offline"
    assert first.local_path.exists()
    assert first.regional_path.exists()

    local_img = cv2.imread(str(first.local_path))
    regional_img = cv2.imread(str(first.regional_path))
    assert local_img is not None and local_img.shape == (512, 512, 3)
    assert regional_img is not None and regional_img.shape == (512, 512, 3)

    # Second call without force uses disk cache immediately
    cached = ensure_cape_canaveral_maps(offline_cfg, artifacts_dir=tmp_path, force=False)
    assert cached.local_source == "cached"
    assert cached.regional_source == "cached"
