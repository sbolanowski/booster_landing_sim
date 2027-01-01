"""Unit tests for Sutton-Graves heating, Langmuir plasma frequency f_p, and audit events."""

from __future__ import annotations

import math
from pathlib import Path

import pytest

from sim_core.application.simulation_runtime import SimulationRuntime
from sim_core.config import load_app_config
from sim_core.domain.enums import EventType
from sim_core.infrastructure.aero.aerothermal import AerothermalPlasmaModel
from sim_core.infrastructure.aero.atmosphere import UsStandardAtmosphere1976
from sim_core.infrastructure.mujoco.physics_engine import MuJoCoPhysicsEngine
from sim_core.infrastructure.storage.parquet_store import ParquetEpisodeStore
from sim_core.infrastructure.vision.pad_detector import OpenCvPadDetector


def test_langmuir_plasma_frequency_and_gps_cutoff_physics() -> None:
    """Verify exact Langmuir f_p = 8.979e-9 * sqrt(n_e) relation and GPS L1 blackout cutoff."""
    cfg = load_app_config()
    atm = UsStandardAtmosphere1976(cfg.atmosphere.isa)
    model = AerothermalPlasmaModel(
        atp_config=cfg.atmosphere.aerothermal_plasma,
        reference_area_m2=cfg.atmosphere.aerodynamics.reference_area_m2,
        gamma=cfg.atmosphere.isa.heat_capacity_ratio_gamma,
    )
    # Critical electron density for GPS L1 (1.57542 GHz) is ~3.078e16 m^-3
    k_lang = cfg.atmosphere.aerothermal_plasma.langmuir_ghz_per_sqrt_ne
    n_crit = (1.57542 / k_lang) ** 2
    assert model.plasma_frequency_ghz(n_crit) == pytest.approx(1.57542, rel=1e-4)
    assert model.plasma_frequency_ghz(0.0) == 0.0

    # Tail-first hypersonic stratosphere (35 km, Mach 5.5) -> active RF/GPS blackout
    s35 = atm.sample(35_000.0)
    hyp = model.step(
        altitude_m=35_000.0,
        air_density_kgpm3=s35.density_kgpm3,
        ambient_temp_k=s35.temperature_k,
        airspeed_mps=5.5 * s35.speed_of_sound_mps,
        mach=5.5,
        vz_mps=-5.5 * s35.speed_of_sound_mps,
        aoa_retro_deg=2.0,
        throttle=0.0,
        dt=0.005,
    )
    assert hyp.stagnation_temp_k > 1400.0
    assert hyp.electron_density_m3 > 3.1e16
    assert hyp.plasma_frequency_ghz >= cfg.atmosphere.aerothermal_plasma.gps_l1_carrier_freq_ghz
    assert hyp.plasma_blackout is True
    assert hyp.plasma_index > 0.3

    # Sub-Mach 2.8 descent (18 km) -> blackout cleared
    s18 = atm.sample(18_000.0)
    low_m = model.step(
        altitude_m=18_000.0,
        air_density_kgpm3=s18.density_kgpm3,
        ambient_temp_k=s18.temperature_k,
        airspeed_mps=2.5 * s18.speed_of_sound_mps,
        mach=2.5,
        vz_mps=-2.5 * s18.speed_of_sound_mps,
        aoa_retro_deg=2.0,
        throttle=0.0,
        dt=0.005,
    )
    assert low_m.plasma_frequency_ghz < cfg.atmosphere.aerothermal_plasma.gps_l1_carrier_freq_ghz
    assert low_m.plasma_blackout is False

    # Nose-first hypersonic ASCENT must NEVER trigger reentry plasma blackout!
    ascent = model.step(
        altitude_m=35_000.0,
        air_density_kgpm3=s35.density_kgpm3,
        ambient_temp_k=s35.temperature_k,
        airspeed_mps=5.5 * s35.speed_of_sound_mps,
        mach=5.5,
        vz_mps=+5.5 * s35.speed_of_sound_mps,
        aoa_retro_deg=178.0,
        throttle=1.0,
        dt=0.005,
    )
    assert ascent.plasma_frequency_ghz == 0.0
    assert ascent.plasma_blackout is False
    assert ascent.plasma_index == 0.0


def test_srp_entry_burn_attenuates_convective_heat_flux() -> None:
    """Firing Supersonic Retropropulsion (Entry Burn) must measurably attenuate heat flux."""
    cfg = load_app_config()
    atm = UsStandardAtmosphere1976(cfg.atmosphere.isa)
    s35 = atm.sample(35_000.0)
    v = 5.5 * s35.speed_of_sound_mps

    m_ballistic = AerothermalPlasmaModel(
        cfg.atmosphere.aerothermal_plasma, cfg.atmosphere.aerodynamics.reference_area_m2
    )
    m_srp = AerothermalPlasmaModel(
        cfg.atmosphere.aerothermal_plasma, cfg.atmosphere.aerodynamics.reference_area_m2
    )
    q_ballistic = m_ballistic.step(
        altitude_m=35_000.0,
        air_density_kgpm3=s35.density_kgpm3,
        ambient_temp_k=s35.temperature_k,
        airspeed_mps=v,
        mach=5.5,
        vz_mps=-v,
        aoa_retro_deg=1.0,
        throttle=0.0,
        dt=0.005,
    )
    q_srp = m_srp.step(
        altitude_m=35_000.0,
        air_density_kgpm3=s35.density_kgpm3,
        ambient_temp_k=s35.temperature_k,
        airspeed_mps=v,
        mach=5.5,
        vz_mps=-v,
        aoa_retro_deg=1.0,
        throttle=1.0,
        dt=0.005,
    )
    assert q_srp.heat_flux_kwpm2 < q_ballistic.heat_flux_kwpm2 * 0.65
    assert q_srp.plasma_frequency_ghz < q_ballistic.plasma_frequency_ghz


def test_runtime_emits_aerothermal_and_blackout_audit_events(tmp_path: Path) -> None:
    """Verify runtime emits PLASMA_BLACKOUT_ENTERED, MAX_Q_REACHED, and PLASMA_BLACKOUT_CLEARED."""
    cfg = load_app_config()
    engine = MuJoCoPhysicsEngine(config=cfg, artifacts_dir=tmp_path)
    detector = OpenCvPadDetector(
        fiducials_config=cfg.sensors.pad_fiducials,
        jpeg_quality=cfg.simulation.transport.jpeg_quality,
    )
    store = ParquetEpisodeStore(artifacts_dir=tmp_path)
    runtime = SimulationRuntime(
        config=cfg,
        physics=engine,
        vision=detector,
        recorder=store,
        lazy_cameras=True,
        idle_sleep=False,
    )
    try:
        # Spawn at 60 km descending tail-first at Mach 5.5 (below blackout onset), start recording
        atm = UsStandardAtmosphere1976(cfg.atmosphere.isa)
        v0 = 5.5 * atm.sample(60_000.0).speed_of_sound_mps
        runtime.request_airborne_spawn(
            position_xyz=(0.0, 0.0, 60_000.0),
            velocity_xyz=(0.0, 0.0, -v0),
            pitch_rad=0.0,
            legs_deployed=False,
            armed=False,
            propellant_kg=2_000.0,
        )
        runtime.set_recording(True)
        runtime.step_once_sync(now_monotonic_s=1.0)

        # Simulate up to 60 s of ballistic reentry (12000 steps at 200 Hz -> 60 km down past Max-Q)
        for idx in range(12000):
            snap = runtime.step_once_sync(now_monotonic_s=2.0 + idx * 0.005)
            if snap.booster.pose.position.z < 4_000.0 and not snap.aerothermal.plasma_blackout:
                break

        runtime.set_recording(False)
        runtime.step_once_sync(now_monotonic_s=50.0)
        summary = runtime.get_last_saved_summary()
        assert summary is not None

        _, rows, events = store.load_episode(summary.metadata.run_id, max_points=500)
        assert len(rows) > 10
        assert any(float(str(r.get("plasma_frequency_ghz", 0.0))) > 1.575 for r in rows)
        event_types = {ev.event_type for ev in events}
        assert EventType.PLASMA_BLACKOUT_ENTERED in event_types
        assert EventType.PLASMA_BLACKOUT_CLEARED in event_types
        assert EventType.MAX_Q_REACHED in event_types
        assert math.isfinite(summary.max_q_kpa) and summary.max_q_kpa > 20.0
    finally:
        engine.close()
