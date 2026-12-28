"""Computer vision adapters and georeferenced Cape Canaveral / LZ-1 map generators."""

from __future__ import annotations

from sim_core.infrastructure.vision.cape_map import (
    CapeMapArtifacts,
    ensure_cape_canaveral_maps,
    generate_cape_canaveral_layer,
    latlon_to_local_enu_m,
    latlon_to_tile_xy,
    meters_per_pixel_mercator,
)
from sim_core.infrastructure.vision.lz1_pad import (
    generate_lz1_pad_texture,
    resolve_aruco_dictionary,
)
from sim_core.infrastructure.vision.pad_detector import OpenCvPadDetector

__all__ = [
    "CapeMapArtifacts",
    "OpenCvPadDetector",
    "ensure_cape_canaveral_maps",
    "generate_cape_canaveral_layer",
    "generate_lz1_pad_texture",
    "latlon_to_local_enu_m",
    "latlon_to_tile_xy",
    "meters_per_pixel_mercator",
    "resolve_aruco_dictionary",
]
