"""Unit tests for 4-tier KSC / Cape Canaveral & spherical Earth map projection and generation."""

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
    """LZ-1 coordinates map to exact ENU origin and LZ-2 sits ~205m West / ~233m North."""
    config = load_app_config()
    emap = config.landing_zone.earth_map

    e0, n0 = latlon_to_local_enu_m(
        emap.origin_lat_deg, emap.origin_lon_deg, emap.origin_lat_deg, emap.origin_lon_deg
    )
    assert e0 == pytest.approx(0.0, abs=1e-6)
    assert n0 == pytest.approx(0.0, abs=1e-6)

    e_lz2, n_lz2 = latlon_to_local_enu_m(
        28.4878, -80.5449, emap.origin_lat_deg, emap.origin_lon_deg
    )
    assert -250.0 < e_lz2 < -160.0
    assert 190.0 < n_lz2 < 270.0

    tx, ty = latlon_to_tile_xy(emap.origin_lat_deg, emap.origin_lon_deg, emap.local_zoom)
    assert 0.0 < tx < 2**emap.local_zoom
    assert 0.0 < ty < 2**emap.local_zoom
    mpp_17 = meters_per_pixel_mercator(emap.origin_lat_deg, zoom=17, tile_px=256)
    assert 0.9 < mpp_17 < 1.2


def test_offline_4tier_earth_and_cape_maps_generate_and_cache(tmp_path: Path) -> None:
    """Offline mode deterministically generates local, mid, regional, and equirectangular globe."""
    config = load_app_config()
    offline_cfg = replace(
        config.landing_zone.earth_map,
        enable_remote_tiles=False,
        texture_size_px=512,
    )

    first = ensure_cape_canaveral_maps(offline_cfg, artifacts_dir=tmp_path, force=True)
    assert first.local_source == "vector_offline"
    assert first.mid_source == "vector_offline"
    assert first.regional_source == "vector_offline"
    assert first.peninsula_source == "vector_offline"
    assert first.continental_source == "vector_offline"
    assert first.globe_source == "vector_offline_globe"

    local_img = cv2.imread(str(first.local_path))
    mid_img = cv2.imread(str(first.mid_path))
    regional_img = cv2.imread(str(first.regional_path))
    peninsula_img = cv2.imread(str(first.peninsula_path))
    continental_img = cv2.imread(str(first.continental_path))
    globe_img = cv2.imread(str(first.globe_path))
    bump_img = cv2.imread(str(first.globe_bump_path))
    assert local_img is not None and local_img.shape == (512, 512, 3)
    assert mid_img is not None and mid_img.shape == (512, 512, 3)
    assert regional_img is not None and regional_img.shape == (512, 512, 3)
    assert peninsula_img is not None and peninsula_img.shape == (512, 512, 3)
    assert continental_img is not None and continental_img.shape == (512, 512, 3)
    assert globe_img is not None and globe_img.shape == (256, 512, 3)
    assert bump_img is not None and bump_img.shape == (256, 512, 3)

    cached = ensure_cape_canaveral_maps(offline_cfg, artifacts_dir=tmp_path, force=False)
    assert cached.local_source == "cached"
    assert cached.mid_source == "cached"
    assert cached.regional_source == "cached"
    assert cached.peninsula_source == "cached"
    assert cached.continental_source == "cached"
    assert cached.globe_source == "cached"
