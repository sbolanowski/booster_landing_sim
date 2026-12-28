"""Unit tests for typed aerospace YAML configuration loading and validation."""

from __future__ import annotations

import shutil
from pathlib import Path

import pytest
import yaml

from sim_core.config import ConfigurationError, load_app_config, resolve_default_config_dir


def test_load_default_app_config_succeeds() -> None:
    """Default Falcon booster and LZ-1 YAML configs load cleanly with aerospace invariants."""
    config = load_app_config()

    assert config.simulation.timing.physics_dt_s == pytest.approx(0.005)
    assert config.booster.geometry.total_height_m == pytest.approx(41.2)
    assert config.booster.mass.dry_mass_kg == pytest.approx(22200.0)
    assert config.booster.landing_legs.leg_count == 4
    assert len(config.sensors.pad_fiducials.all_marker_ids) == 8
    assert config.landing_zone.landing_pad.name == "LZ-1"
    assert config.landing_zone.landing_pad.radius_m == pytest.approx(18.0)
    assert config.mission.name == "phase0_testbench"
    assert config.mission.phase == 0
    assert len(config.config_hash) == 64


def test_config_hash_is_deterministic() -> None:
    """Loading identical configuration twice produces the exact same SHA-256 digest."""
    first = load_app_config()
    second = load_app_config()

    assert first.config_hash == second.config_hash


def test_missing_config_file_raises_configuration_error(tmp_path: Path) -> None:
    """Missing YAML files raise a descriptive ConfigurationError."""
    with pytest.raises(ConfigurationError, match="not found"):
        load_app_config(config_dir=tmp_path)


def test_invalid_corridor_geofence_bounds_raise_configuration_error(tmp_path: Path) -> None:
    """Inverted flight-corridor min/max bounds are rejected during validation."""
    default_dir = resolve_default_config_dir()
    shutil.copytree(default_dir, tmp_path / "configs")
    sim_yaml = tmp_path / "configs" / "constants" / "simulation.yaml"

    data = yaml.safe_load(sim_yaml.read_text(encoding="utf-8"))
    data["corridor_geofence"]["min_x_m"] = 200.0
    data["corridor_geofence"]["max_x_m"] = -200.0
    sim_yaml.write_text(yaml.safe_dump(data), encoding="utf-8")

    with pytest.raises(ConfigurationError, match="min_x_m"):
        load_app_config(config_dir=tmp_path / "configs")


def test_overlapping_macro_and_micro_fiducial_ids_raise_configuration_error(
    tmp_path: Path,
) -> None:
    """Duplicate ArUco marker IDs across macro and micro rings are rejected."""
    default_dir = resolve_default_config_dir()
    shutil.copytree(default_dir, tmp_path / "configs")
    sensors_yaml = tmp_path / "configs" / "constants" / "sensors.yaml"

    data = yaml.safe_load(sensors_yaml.read_text(encoding="utf-8"))
    data["pad_fiducials"]["micro_marker_ids"] = [3, 5, 6, 7]
    sensors_yaml.write_text(yaml.safe_dump(data), encoding="utf-8")

    with pytest.raises(ConfigurationError, match="unique"):
        load_app_config(config_dir=tmp_path / "configs")


def test_missing_required_booster_field_raises_configuration_error(tmp_path: Path) -> None:
    """Deleting a required physical constant prevents silent fallback to magic numbers."""
    default_dir = resolve_default_config_dir()
    shutil.copytree(default_dir, tmp_path / "configs")
    booster_yaml = tmp_path / "configs" / "constants" / "booster.yaml"

    data = yaml.safe_load(booster_yaml.read_text(encoding="utf-8"))
    del data["mass"]["dry_mass_kg"]
    booster_yaml.write_text(yaml.safe_dump(data), encoding="utf-8")

    with pytest.raises(ConfigurationError, match="dry_mass_kg"):
        load_app_config(config_dir=tmp_path / "configs")


def test_invalid_leg_count_raises_configuration_error(tmp_path: Path) -> None:
    """Non-4-leg Falcon booster configurations are rejected."""
    default_dir = resolve_default_config_dir()
    shutil.copytree(default_dir, tmp_path / "configs")
    booster_yaml = tmp_path / "configs" / "constants" / "booster.yaml"

    data = yaml.safe_load(booster_yaml.read_text(encoding="utf-8"))
    data["landing_legs"]["leg_count"] = 3
    booster_yaml.write_text(yaml.safe_dump(data), encoding="utf-8")

    with pytest.raises(ConfigurationError, match="leg_count"):
        load_app_config(config_dir=tmp_path / "configs")
