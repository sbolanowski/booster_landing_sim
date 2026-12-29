"""MuJoCo 6-DoF Falcon booster physics engine, variable-mass TVC, legs, and dual-cam renderer."""

from __future__ import annotations

import math
import threading
from pathlib import Path
from typing import Final

import mujoco
import numpy as np

from sim_core.config.constants import GENERATED_SUBDIR, PAD_TEXTURE_FILENAME
from sim_core.config.models import AppConfig
from sim_core.domain.entities import (
    AeroThermalTelemetry,
    BoosterState,
    ControlSurfacesTelemetry,
    ImuSample,
    PropulsionTelemetry,
    RadarAltimeterSample,
)
from sim_core.domain.enums import CameraId, GridFinsDeploymentState, LegDeploymentState
from sim_core.domain.value_objects import (
    BoosterCommand,
    EulerAngles,
    Pose3D,
    Twist3D,
    Vector3,
)
from sim_core.infrastructure.mujoco.world_builder import build_booster_mjcf_xml
from sim_core.infrastructure.vision.cape_map import ensure_cape_canaveral_maps
from sim_core.infrastructure.vision.lz1_pad import generate_lz1_pad_texture

_BOOSTER_BODY_NAME: Final[str] = "booster"
_PAD_GEOM_NAME: Final[str] = "pad_geom"
_GROUND_GEOM_NAME: Final[str] = "ground"
_PLUME_GEOM_NAME: Final[str] = "exhaust_plume"
_IMU_ACCEL_SENSOR_NAME: Final[str] = "imu_accel"
_IMU_GYRO_SENSOR_NAME: Final[str] = "imu_gyro"
_MUJOCO_RANGEFINDER_NO_HIT: Final[float] = 0.0
_WRENCH_DOF_COUNT: Final[int] = 6
_RADIANS_TO_DEGREES: Final[float] = 180.0 / math.pi
_DEGREES_TO_RADIANS: Final[float] = math.pi / 180.0
_MIN_COS_TILT: Final[float] = 0.55
_MIN_VERT_ACCEL_REF_MPS2: Final[float] = 1.5
_STEFAN_BOLTZMANN: Final[float] = 5.670374419e-8
_GRID_FIN_DEPLOY_DURATION_S: Final[float] = 2.2
_GRID_FIN_STOWED_FOLD_RAD: Final[float] = 0.5 * math.pi


class MuJoCoPhysicsEngine:
    """MuJoCo implementation of `PhysicsEnginePort` for the Falcon 9 Block 5 class booster."""

    def __init__(self, config: AppConfig, artifacts_dir: Path) -> None:
        """Compile procedural Falcon booster + LZ-1 MJCF model and allocate thread-safe buffers."""
        self._config = config
        self._artifacts_dir = artifacts_dir
        self._rng = np.random.default_rng(config.mission.default_seed)
        self._state_lock = threading.Lock()
        self._render_lock = threading.Lock()

        texture_path = artifacts_dir / GENERATED_SUBDIR / PAD_TEXTURE_FILENAME
        generate_lz1_pad_texture(
            pad_config=config.landing_zone.landing_pad,
            fiducials_config=config.sensors.pad_fiducials,
            output_path=texture_path,
        )
        cape_maps = ensure_cape_canaveral_maps(
            map_config=config.landing_zone.earth_map,
            artifacts_dir=artifacts_dir,
            force=False,
        )

        xml_content = build_booster_mjcf_xml(
            config=config,
            pad_texture_path=texture_path,
            local_map_texture_path=cape_maps.local_path,
            mid_map_texture_path=cape_maps.mid_path,
            regional_map_texture_path=cape_maps.regional_path,
        )
        self._model = mujoco.MjModel.from_xml_string(xml_content)
        self._data = mujoco.MjData(self._model)
        self._render_data = mujoco.MjData(self._model)

        self._booster_body_id = int(
            mujoco.mj_name2id(self._model, mujoco.mjtObj.mjOBJ_BODY, _BOOSTER_BODY_NAME)
        )
        self._accel_sensor_id = int(
            mujoco.mj_name2id(self._model, mujoco.mjtObj.mjOBJ_SENSOR, _IMU_ACCEL_SENSOR_NAME)
        )
        self._gyro_sensor_id = int(
            mujoco.mj_name2id(self._model, mujoco.mjtObj.mjOBJ_SENSOR, _IMU_GYRO_SENSOR_NAME)
        )
        self._radar_sensor_id = int(
            mujoco.mj_name2id(
                self._model,
                mujoco.mjtObj.mjOBJ_SENSOR,
                config.sensors.radar_altimeter.sensor_name,
            )
        )
        self._plume_geom_id = int(
            mujoco.mj_name2id(self._model, mujoco.mjtObj.mjOBJ_GEOM, _PLUME_GEOM_NAME)
        )
        self._surface_geom_ids = frozenset(
            int(mujoco.mj_name2id(self._model, mujoco.mjtObj.mjOBJ_GEOM, g_name))
            for g_name in (_PAD_GEOM_NAME, _GROUND_GEOM_NAME)
        )
        self._leg_foot_geom_ids = tuple(
            int(mujoco.mj_name2id(self._model, mujoco.mjtObj.mjOBJ_GEOM, f"leg_{i}_foot"))
            for i in range(4)
        )
        self._leg_joint_qpos_adrs = tuple(
            int(
                self._model.jnt_qposadr[
                    mujoco.mj_name2id(self._model, mujoco.mjtObj.mjOBJ_JOINT, f"leg_{i}_hinge")
                ]
            )
            for i in range(4)
        )
        self._fin_deploy_qpos_adrs = tuple(
            int(
                self._model.jnt_qposadr[
                    mujoco.mj_name2id(self._model, mujoco.mjtObj.mjOBJ_JOINT, f"fin_{i}_deploy")
                ]
            )
            for i in range(4)
        )
        self._tvc_pitch_act_id = int(
            mujoco.mj_name2id(self._model, mujoco.mjtObj.mjOBJ_ACTUATOR, "tvc_pitch_act")
        )
        self._tvc_yaw_act_id = int(
            mujoco.mj_name2id(self._model, mujoco.mjtObj.mjOBJ_ACTUATOR, "tvc_yaw_act")
        )
        self._fin_deploy_act_ids = tuple(
            int(
                mujoco.mj_name2id(
                    self._model, mujoco.mjtObj.mjOBJ_ACTUATOR, f"fin_{i}_deploy_act"
                )
            )
            for i in range(4)
        )
        self._fin_act_ids = tuple(
            int(mujoco.mj_name2id(self._model, mujoco.mjtObj.mjOBJ_ACTUATOR, f"fin_{i}_act"))
            for i in range(4)
        )
        self._leg_act_ids = tuple(
            int(mujoco.mj_name2id(self._model, mujoco.mjtObj.mjOBJ_ACTUATOR, f"leg_{i}_act"))
            for i in range(4)
        )

        legs_cfg = config.booster.landing_legs
        self._leg_stowed_rad = (
            math.pi - legs_cfg.stowed_angle_from_vertical_deg * _DEGREES_TO_RADIANS
        )
        self._leg_deployed_rad = legs_cfg.deployed_angle_from_vertical_deg * _DEGREES_TO_RADIANS
        self._pad_top_z_m = (
            config.landing_zone.landing_pad.center_m[2]
            + 0.5 * config.landing_zone.landing_pad.thickness_m
        )
        self._foot_lowest_offset_m = (
            legs_cfg.hinge_z_from_com_m
            - legs_cfg.leg_length_m * math.cos(self._leg_deployed_rad)
            - legs_cfg.footpad_radius_m
        )

        self._interstage_renderer: mujoco.Renderer | None = None
        self._belly_renderer: mujoco.Renderer | None = None
        self._scene_option = mujoco.MjvOption()
        # Hide MuJoCo's debug yellow rangefinder laser ray from onboard camera feeds
        self._scene_option.flags[mujoco.mjtVisFlag.mjVIS_RANGEFINDER] = 0

        self._initial_propellant_kg = config.booster.mass.testbench_propellant_kg
        self._propellant_kg = self._initial_propellant_kg
        self._filtered_thrust_n = 0.0
        self._throttle = 0.0
        self._tvc_pitch_rad = 0.0
        self._tvc_yaw_rad = 0.0
        self._grid_fins_rad = [0.0, 0.0, 0.0, 0.0]
        self._fins_target_deployed = True
        self._fins_progress = 1.0
        self._legs_target_deployed = config.mission.initial_legs_deployed
        self._legs_progress = 1.0 if self._legs_target_deployed else 0.0
        self._attitude_override = False
        self._sas_mode = "STABILITY"
        self._tps_temp_k = config.atmosphere.aerothermal_plasma.tps_initial_temp_k
        self._latest_aero = AeroThermalTelemetry(tps_temp_k=self._tps_temp_k)
        self._latest_propulsion = self._build_propulsion_telemetry_unlocked(
            isp_s=config.booster.propulsion.isp_sl_s
        )

        self.reset(config.mission.default_seed)

    def reset(self, seed: int) -> BoosterState:
        """Reset booster pose, propellant tanks, TVC, fins, and legs deterministically."""
        with self._state_lock:
            self._rng = np.random.default_rng(seed)
            self._propellant_kg = self._initial_propellant_kg
            self._filtered_thrust_n = 0.0
            self._throttle = 0.0
            self._tvc_pitch_rad = 0.0
            self._tvc_yaw_rad = 0.0
            self._grid_fins_rad = [0.0, 0.0, 0.0, 0.0]
            self._fins_target_deployed = True
            self._fins_progress = 1.0
            self._legs_target_deployed = self._config.mission.initial_legs_deployed
            self._legs_progress = 1.0 if self._legs_target_deployed else 0.0
            self._attitude_override = False
            self._sas_mode = "STABILITY"
            self._tps_temp_k = self._config.atmosphere.aerothermal_plasma.tps_initial_temp_k

            mujoco.mj_resetData(self._model, self._data)
            self._data.xfrc_applied[:] = 0.0
            self._sync_mass_properties_unlocked()

            fin_deploy_angle = self._current_fin_deploy_angle_rad()
            for q_adr, act_id in zip(
                self._fin_deploy_qpos_adrs, self._fin_deploy_act_ids, strict=True
            ):
                self._data.qpos[q_adr] = fin_deploy_angle
                self._data.ctrl[act_id] = fin_deploy_angle

            leg_angle = self._current_leg_hinge_angle_rad()
            for q_adr, act_id in zip(self._leg_joint_qpos_adrs, self._leg_act_ids, strict=True):
                self._data.qpos[q_adr] = leg_angle
                self._data.ctrl[act_id] = leg_angle

            self._update_plume_visual_unlocked(0.0)
            mujoco.mj_forward(self._model, self._data)
            self._latest_aero = self._evaluate_aerothermal_unlocked(
                self._read_booster_state_unlocked(), 0.0
            )
            self._latest_propulsion = self._build_propulsion_telemetry_unlocked(
                isp_s=self._config.booster.propulsion.isp_sl_s
            )
            return self._read_booster_state_unlocked()

    def set_legs_deployed(self, deployed: bool) -> None:
        """Command the 4 shock-absorbing landing legs to deploy or stow."""
        with self._state_lock:
            self._legs_target_deployed = deployed

    def set_grid_fins_deployed(self, deployed: bool) -> None:
        """Command the 4 cast-titanium grid fins to unfold (True) or stow flat (False)."""
        with self._state_lock:
            self._fins_target_deployed = deployed

    def set_attitude_override(self, enabled: bool) -> None:
        """Enable unlimited 360-deg body-rate override or restore 20-deg SAS tilt limit."""
        with self._state_lock:
            self._attitude_override = enabled

    def set_sas_mode(self, mode: str) -> None:
        """Set KSP-style SAS attitude hold target mode (e.g. PROGRADE, RETROGRADE, NORMAL)."""
        with self._state_lock:
            self._sas_mode = mode

    def set_initial_flight_state(
        self,
        position_xyz: tuple[float, float, float],
        velocity_xyz: tuple[float, float, float],
        pitch_rad: float = 0.0,
        legs_deployed: bool = False,
        propellant_kg: float | None = None,
        grid_fins_deployed: bool = True,
    ) -> BoosterState:
        """Place booster cleanly into an airborne initial condition (e.g. 75 km stage sep)."""
        with self._state_lock:
            if propellant_kg is not None:
                self._initial_propellant_kg = max(1.0, propellant_kg)
                self._propellant_kg = max(0.0, propellant_kg)
            self._legs_target_deployed = legs_deployed
            self._legs_progress = 1.0 if legs_deployed else 0.0
            self._fins_target_deployed = grid_fins_deployed
            self._fins_progress = 1.0 if grid_fins_deployed else 0.0
            self._filtered_thrust_n = 0.0
            self._throttle = 0.0
            self._tvc_pitch_rad = 0.0
            self._tvc_yaw_rad = 0.0
            self._grid_fins_rad = [0.0, 0.0, 0.0, 0.0]

            self._data.qpos[0] = position_xyz[0]
            self._data.qpos[1] = position_xyz[1]
            self._data.qpos[2] = position_xyz[2]
            # Exact unit quaternion for intrinsic pitch around +Y_W (0=up, +pi/2=East, -pi/2=West)
            half_p = 0.5 * pitch_rad
            self._data.qpos[3] = math.cos(half_p)
            self._data.qpos[4] = 0.0
            self._data.qpos[5] = math.sin(half_p)
            self._data.qpos[6] = 0.0

            self._data.qvel[0] = velocity_xyz[0]
            self._data.qvel[1] = velocity_xyz[1]
            self._data.qvel[2] = velocity_xyz[2]
            self._data.qvel[3] = 0.0
            self._data.qvel[4] = 0.0
            self._data.qvel[5] = 0.0
            self._data.xfrc_applied[:] = 0.0

            self._sync_mass_properties_unlocked()
            fin_deploy_angle = self._current_fin_deploy_angle_rad()
            for q_adr, act_id in zip(
                self._fin_deploy_qpos_adrs, self._fin_deploy_act_ids, strict=True
            ):
                self._data.qpos[q_adr] = fin_deploy_angle
                self._data.ctrl[act_id] = fin_deploy_angle

            leg_angle = self._current_leg_hinge_angle_rad()
            for q_adr, act_id in zip(self._leg_joint_qpos_adrs, self._leg_act_ids, strict=True):
                self._data.qpos[q_adr] = leg_angle
                self._data.ctrl[act_id] = leg_angle

            self._update_plume_visual_unlocked(0.0)
            mujoco.mj_forward(self._model, self._data)
            state = self._read_booster_state_unlocked()
            self._latest_aero = self._evaluate_aerothermal_unlocked(state, 0.0)
            self._latest_propulsion = self._build_propulsion_telemetry_unlocked(
                isp_s=self._config.booster.propulsion.isp_vac_s
            )
            return state

    def step(self, command: BoosterCommand, propulsion_disabled: bool) -> BoosterState:
        """Advance 6-DoF booster physics, aerothermodynamics, TVC, fins, legs, and mass."""
        with self._state_lock:
            dt = self._config.simulation.timing.physics_dt_s
            self._advance_leg_deployment_unlocked(dt)

            state = self._read_booster_state_unlocked()
            aero_snapshot, aero_force_w = self._compute_aero_and_plasma_unlocked(state, dt)
            self._latest_aero = aero_snapshot

            if propulsion_disabled or self._propellant_kg <= 0.0:
                self._filtered_thrust_n = 0.0
                self._throttle = 0.0
                self._tvc_pitch_rad *= 0.85
                self._tvc_yaw_rad *= 0.85
                for idx in range(4):
                    self._grid_fins_rad[idx] *= 0.85
                wrench = np.array(
                    [aero_force_w[0], aero_force_w[1], aero_force_w[2], 0.0, 0.0, 0.0],
                    dtype=np.float64,
                )
                isp_now = self._config.booster.propulsion.isp_sl_s
            else:
                wrench, isp_now = self._compute_tvc_and_propulsion_wrench_unlocked(
                    state=state,
                    command=command,
                    aero_force_w=aero_force_w,
                    dt=dt,
                )

            self._apply_joint_actuators_unlocked()
            self._update_plume_visual_unlocked(self._throttle)
            self._data.xfrc_applied[self._booster_body_id] = wrench
            mujoco.mj_step(self._model, self._data)

            self._latest_propulsion = self._build_propulsion_telemetry_unlocked(isp_s=isp_now)
            return self._read_booster_state_unlocked()

    def _advance_leg_deployment_unlocked(self, dt: float) -> None:
        """Ramp 4-leg pneumatic and 4-grid-fin hydraulic deployment smoothly."""
        rate = dt / self._config.booster.landing_legs.deploy_duration_s
        if self._legs_target_deployed:
            self._legs_progress = min(1.0, self._legs_progress + rate)
        else:
            self._legs_progress = max(0.0, self._legs_progress - rate)

        fin_rate = dt / _GRID_FIN_DEPLOY_DURATION_S
        if self._fins_target_deployed:
            self._fins_progress = min(1.0, self._fins_progress + fin_rate)
        else:
            self._fins_progress = max(0.0, self._fins_progress - fin_rate)

    def _current_fin_deploy_angle_rad(self) -> float:
        """Interpolate grid-fin fold angle from stowed (`+pi/2` flat) to deployed (`0.0`)."""
        return (1.0 - self._fins_progress) * _GRID_FIN_STOWED_FOLD_RAD

    def _current_leg_hinge_angle_rad(self) -> float:
        """Interpolate leg hinge angle from `stowed` (upward) to `deployed` (52 deg down)."""
        return self._leg_stowed_rad + self._legs_progress * (
            self._leg_deployed_rad - self._leg_stowed_rad
        )

    def _apply_joint_actuators_unlocked(self) -> None:
        """Write TVC nozzle, 4 Grid-Fin deploy/steer, and 4 Landing-Leg angles to MuJoCo."""
        self._data.ctrl[self._tvc_pitch_act_id] = self._tvc_pitch_rad
        self._data.ctrl[self._tvc_yaw_act_id] = self._tvc_yaw_rad
        fin_deploy_angle = self._current_fin_deploy_angle_rad()
        for idx, (dep_act_id, act_id) in enumerate(
            zip(self._fin_deploy_act_ids, self._fin_act_ids, strict=True)
        ):
            self._data.ctrl[dep_act_id] = fin_deploy_angle
            self._data.ctrl[act_id] = self._grid_fins_rad[idx] * self._fins_progress
        leg_angle = self._current_leg_hinge_angle_rad()
        for act_id in self._leg_act_ids:
            self._data.ctrl[act_id] = leg_angle

    def _update_plume_visual_unlocked(self, throttle: float) -> None:
        """Toggle Merlin exhaust plume visibility and length proportional to active throttle."""
        if self._plume_geom_id < 0:
            return
        alpha = min(0.88, 0.25 + 0.65 * throttle) if throttle > 0.02 else 0.0
        self._model.geom_rgba[self._plume_geom_id, 3] = alpha
        mat_id = int(self._model.geom_matid[self._plume_geom_id])
        if mat_id >= 0:
            self._model.mat_rgba[mat_id, 3] = alpha

    def _sync_mass_properties_unlocked(self) -> float:
        """Update MuJoCo booster body mass and principal inertia from remaining propellant."""
        mass_cfg = self._config.booster.mass
        total_mass = mass_cfg.dry_mass_kg + self._propellant_kg
        fill_frac = max(0.0, min(1.0, self._propellant_kg / mass_cfg.max_reentry_propellant_kg))
        ixx = mass_cfg.dry_inertia_ixx_iyy_kgm2 + fill_frac * (
            mass_cfg.wet_inertia_ixx_iyy_kgm2 - mass_cfg.dry_inertia_ixx_iyy_kgm2
        )
        izz = mass_cfg.dry_inertia_izz_kgm2 + fill_frac * (
            mass_cfg.wet_inertia_izz_kgm2 - mass_cfg.dry_inertia_izz_kgm2
        )
        self._model.body_mass[self._booster_body_id] = total_mass
        self._model.body_inertia[self._booster_body_id] = np.array(
            [ixx, ixx, izz], dtype=np.float64
        )
        return total_mass

    def _compute_aero_and_plasma_unlocked(
        self, state: BoosterState, dt: float
    ) -> tuple[AeroThermalTelemetry, tuple[float, float, float]]:
        """Evaluate exponential ISA density, Mach drag, Sutton-Graves heat flux, and plasma."""
        isa = self._config.atmosphere.isa
        aero_cfg = self._config.atmosphere.aerodynamics
        atp_cfg = self._config.atmosphere.aerothermal_plasma

        alt_m = max(0.0, state.pose.position.z)
        rho = isa.sea_level_density_kgpm3 * math.exp(-alt_m / isa.scale_height_m)
        temp_k = max(216.65, isa.sea_level_temperature_k - 0.0065 * min(11000.0, alt_m))
        sound_speed = math.sqrt(
            isa.heat_capacity_ratio_gamma * isa.specific_gas_constant_j_pkgk * temp_k
        )

        vel = state.twist.linear
        speed = vel.norm()
        mach = speed / sound_speed if sound_speed > 0.0 else 0.0
        q_pa = 0.5 * rho * speed * speed

        if mach < 0.85:
            cd = aero_cfg.subsonic_axial_cd
        elif mach < 1.30:
            blend = (mach - 0.85) / 0.45
            cd = aero_cfg.subsonic_axial_cd + blend * (
                aero_cfg.transonic_peak_axial_cd - aero_cfg.subsonic_axial_cd
            )
        else:
            cd = aero_cfg.supersonic_axial_cd

        drag_mag_n = q_pa * cd * aero_cfg.reference_area_m2
        if speed > 1e-4:
            inv_spd = -drag_mag_n / speed
            drag_w = (vel.x * inv_spd, vel.y * inv_spd, vel.z * inv_spd)
            rot_mat = self._data.xmat[self._booster_body_id].reshape(3, 3)
            body_z_w = rot_mat[:, 2]
            retro_dot = -(
                float(body_z_w[0]) * vel.x
                + float(body_z_w[1]) * vel.y
                + float(body_z_w[2]) * vel.z
            ) / speed
            aoa_retro_deg = math.acos(max(-1.0, min(1.0, retro_dot))) * _RADIANS_TO_DEGREES
        else:
            drag_w = (0.0, 0.0, 0.0)
            aoa_retro_deg = 0.0

        # Sutton-Graves stagnation convective heat flux (W/m^2 -> kW/m^2) with SRP attenuation
        srp_factor = (
            atp_cfg.srp_entry_burn_heat_attenuation
            if (self._throttle > 0.2 and mach > 2.0)
            else 1.0
        )
        q_dot_wpm2 = (
            atp_cfg.sutton_graves_k
            * math.sqrt(rho / atp_cfg.effective_blunt_radius_m)
            * (speed**3)
            * srp_factor
        )
        q_dot_kwpm2 = q_dot_wpm2 * 1e-3

        # Lumped octaweb TPS thermal balance with Stefan-Boltzmann radiative cooling
        rad_cooling_wpm2 = (
            atp_cfg.tps_emissivity
            * _STEFAN_BOLTZMANN
            * max(0.0, self._tps_temp_k**4 - temp_k**4)
        )
        net_heat_w = (q_dot_wpm2 - rad_cooling_wpm2) * aero_cfg.reference_area_m2
        self._tps_temp_k = max(
            temp_k,
            self._tps_temp_k + (net_heat_w / atp_cfg.tps_thermal_mass_j_pk) * dt,
        )

        # Normalized ionized plasma sheath index & RF/GPS blackout threshold
        if q_dot_kwpm2 <= atp_cfg.plasma_onset_heat_flux_kwpm2:
            plasma_idx = 0.0
        else:
            span = atp_cfg.plasma_full_sheath_heat_flux_kwpm2 - atp_cfg.plasma_onset_heat_flux_kwpm2
            plasma_idx = min(1.0, (q_dot_kwpm2 - atp_cfg.plasma_onset_heat_flux_kwpm2) / span)

        plasma_blackout = plasma_idx >= 0.45
        total_mass = self._model.body_mass[self._booster_body_id]
        g_load = (
            (self._filtered_thrust_n + drag_mag_n)
            / (total_mass * self._config.booster.propulsion.standard_gravity_mps2)
            if total_mass > 0.0
            else 1.0
        )

        return (
            AeroThermalTelemetry(
                mach=round(mach, 4),
                dynamic_pressure_kpa=round(q_pa * 1e-3, 3),
                air_density_kgpm3=round(rho, 5),
                aoa_retro_deg=round(aoa_retro_deg, 2),
                aero_drag_kn=round(drag_mag_n * 1e-3, 3),
                heat_flux_kwpm2=round(q_dot_kwpm2, 3),
                tps_temp_k=round(self._tps_temp_k, 2),
                plasma_index=round(plasma_idx, 4),
                plasma_blackout=plasma_blackout,
                g_load_axial=round(g_load, 3),
            ),
            drag_w,
        )

    def _evaluate_aerothermal_unlocked(
        self, state: BoosterState, dt: float
    ) -> AeroThermalTelemetry:
        """Read initial aerothermal snapshot without mutating thermal history."""
        snap, _ = self._compute_aero_and_plasma_unlocked(state, dt)
        return snap

    def _compute_tvc_and_propulsion_wrench_unlocked(
        self,
        state: BoosterState,
        command: BoosterCommand,
        aero_force_w: tuple[float, float, float],
        dt: float,
    ) -> tuple[np.ndarray, float]:
        """Compute Merlin TVC thrust, gimbal deflections, grid-fin angles, and mass depletion."""
        tb = self._config.simulation.testbench_control
        prop_cfg = self._config.booster.propulsion
        surf_cfg = self._config.booster.surfaces
        isa_cfg = self._config.atmosphere.isa

        total_mass = self._sync_mass_properties_unlocked()
        alt_m = max(0.0, state.pose.position.z)
        pressure_ratio = math.exp(-alt_m / isa_cfg.scale_height_m)
        max_thrust_n = prop_cfg.max_thrust_vac_n - pressure_ratio * (
            prop_cfg.max_thrust_vac_n - prop_cfg.max_thrust_sl_n
        )
        isp_s = prop_cfg.isp_vac_s - pressure_ratio * (prop_cfg.isp_vac_s - prop_cfg.isp_sl_s)

        yaw = state.pose.orientation.yaw
        roll = state.pose.orientation.roll
        pitch = state.pose.orientation.pitch
        vel_w = state.twist.linear
        ang_b = state.twist.angular

        desired_vel_w = command.to_world_linear_velocity(yaw_rad=yaw)
        legs_on_pad = any(self._detect_leg_contacts_unlocked())
        direct_throttle = command.throttle_cmd > 1e-4
        climb_assist = (not direct_throttle) and (command.vz_mps > 1e-4)
        engine_active = direct_throttle or climb_assist

        if direct_throttle:
            target_thrust_n = max(0.0, min(max_thrust_n, command.throttle_cmd * max_thrust_n))
            pitch_frac = command.vx_mps / max(1.0, tb.max_horizontal_vel_mps)
            roll_frac = -command.vy_mps / max(1.0, tb.max_horizontal_vel_mps)
            desired_pitch = max(
                -tb.max_tilt_rad, min(tb.max_tilt_rad, pitch_frac * tb.max_tilt_rad)
            )
            desired_roll = max(
                -tb.max_tilt_rad, min(tb.max_tilt_rad, roll_frac * tb.max_tilt_rad)
            )
        elif climb_assist:
            ax_des = tb.velocity_kp_xy * (desired_vel_w.x - vel_w.x)
            ay_des = tb.velocity_kp_xy * (desired_vel_w.y - vel_w.y)
            az_des = prop_cfg.standard_gravity_mps2 + tb.velocity_kp_z * (
                desired_vel_w.z - vel_w.z
            )
            az_ref = max(_MIN_VERT_ACCEL_REF_MPS2, az_des)
            max_horiz = az_ref * math.tan(tb.max_tilt_rad)
            horiz_norm = math.hypot(ax_des, ay_des)
            if horiz_norm > max_horiz and horiz_norm > 0.0:
                scale = max_horiz / horiz_norm
                ax_des *= scale
                ay_des *= scale

            cos_yaw = math.cos(yaw)
            sin_yaw = math.sin(yaw)
            ax_b = ax_des * cos_yaw + ay_des * sin_yaw
            ay_b = -ax_des * sin_yaw + ay_des * cos_yaw

            desired_pitch = max(-tb.max_tilt_rad, min(tb.max_tilt_rad, math.atan2(ax_b, az_ref)))
            desired_roll = max(-tb.max_tilt_rad, min(tb.max_tilt_rad, math.atan2(-ay_b, az_ref)))

            rot_mat = self._data.xmat[self._booster_body_id].reshape(3, 3)
            cos_tilt = max(_MIN_COS_TILT, float(rot_mat[2, 2]))
            target_thrust_n = max(0.0, min(max_thrust_n, total_mass * max(0.0, az_des) / cos_tilt))

            if not self._config.mission.testbench_hover_assist and target_thrust_n > 0.0:
                min_thrust_n = prop_cfg.min_active_throttle * max_thrust_n
                target_thrust_n = max(min_thrust_n, target_thrust_n)
        else:
            # Engine cutoff: zero thrust, zero fuel burn, true Newtonian gravity freefall.
            target_thrust_n = 0.0
            if legs_on_pad:
                desired_pitch = 0.0
                desired_roll = 0.0
            else:
                pitch_frac = command.vx_mps / max(1.0, tb.max_horizontal_vel_mps)
                roll_frac = -command.vy_mps / max(1.0, tb.max_horizontal_vel_mps)
                desired_pitch = max(
                    -tb.max_tilt_rad, min(tb.max_tilt_rad, pitch_frac * tb.max_tilt_rad)
                )
                desired_roll = max(
                    -tb.max_tilt_rad, min(tb.max_tilt_rad, roll_frac * tb.max_tilt_rad)
                )

        if target_thrust_n <= 0.0:
            # Rapid Merlin shutdown so flame and thrust extinguish cleanly on Space release / CUT.
            spool_down_tau = min(0.025, prop_cfg.thrust_spool_tau_s)
            spool_alpha = min(1.0, dt / spool_down_tau)
            self._filtered_thrust_n += spool_alpha * (0.0 - self._filtered_thrust_n)
            if self._filtered_thrust_n < 1500.0:
                self._filtered_thrust_n = 0.0
        else:
            spool_alpha = min(1.0, dt / prop_cfg.thrust_spool_tau_s)
            self._filtered_thrust_n += spool_alpha * (target_thrust_n - self._filtered_thrust_n)

        self._throttle = max(0.0, min(1.0, self._filtered_thrust_n / max_thrust_n))
        if not engine_active and self._throttle < 0.015:
            self._filtered_thrust_n = 0.0
            self._throttle = 0.0

        # Deplete LOX/RP-1 propellant mass: dm/dt = -T / (Isp * g0)
        if self._filtered_thrust_n > 1.0 and dt > 0.0:
            dm_kg = (self._filtered_thrust_n * dt) / (isp_s * prop_cfg.standard_gravity_mps2)
            self._propellant_kg = max(0.0, self._propellant_kg - dm_kg)
            self._sync_mass_properties_unlocked()

        # Attitude torque allocation -> 2-axis TVC gimbal (when burning) + Grid Fins / RCS
        ixx_now = float(self._model.body_inertia[self._booster_body_id, 0])
        izz_now = float(self._model.body_inertia[self._booster_body_id, 2])
        rot_mat = self._data.xmat[self._booster_body_id].reshape(3, 3)
        body_z_world = rot_mat[:, 2]

        if self._sas_mode != "STABILITY":
            # KSP-style 3D vector attitude hold (Prograde, Retrograde, Normal, Anti-Normal,
            # Radial Out/In, Target LZ-1) with smooth full-360° slewing and zero gimbal lock.
            if legs_on_pad and not engine_active:
                alpha_roll = -4.6 * ang_b.x
                alpha_pitch = -4.6 * ang_b.y
            else:
                d_des = self._resolve_sas_target_vector_unlocked(state)
                dot_align = float(np.clip(np.dot(body_z_world, d_des), -1.0, 1.0))
                cross_w = np.cross(body_z_world, d_des)
                cross_norm = float(np.linalg.norm(cross_w))
                if cross_norm < 1e-5 and dot_align < -0.99:
                    err_w = rot_mat[:, 1] * math.pi
                elif cross_norm > 1e-6:
                    err_w = (cross_w / cross_norm) * math.atan2(cross_norm, dot_align)
                else:
                    err_w = np.zeros(3, dtype=np.float64)
                err_b = rot_mat.T @ err_w
                max_slew_radps = 1.05
                target_wx_b = max(-max_slew_radps, min(max_slew_radps, 2.2 * float(err_b[0])))
                target_wy_b = max(-max_slew_radps, min(max_slew_radps, 2.2 * float(err_b[1])))
                alpha_roll = 5.2 * (target_wx_b - ang_b.x)
                alpha_pitch = 5.2 * (target_wy_b - ang_b.y)
        elif self._attitude_override:
            # Unlimited 360-deg Acro/Gravity-Turn mode: direct body angular rate control
            # with smooth SAS rate-damping hold when WASD keys are released (zero gimbal lock)
            if legs_on_pad and not engine_active:
                target_wx_b = 0.0
                target_wy_b = 0.0
            else:
                max_override_rate_radps = 0.90
                pitch_frac = max(
                    -1.0, min(1.0, command.vx_mps / max(1.0, tb.max_horizontal_vel_mps))
                )
                roll_frac = max(
                    -1.0, min(1.0, -command.vy_mps / max(1.0, tb.max_horizontal_vel_mps))
                )
                target_wx_b = roll_frac * max_override_rate_radps
                target_wy_b = pitch_frac * max_override_rate_radps
            override_rate_kp = 4.6
            alpha_roll = override_rate_kp * (target_wx_b - ang_b.x)
            alpha_pitch = override_rate_kp * (target_wy_b - ang_b.y)
        else:
            alpha_roll = tb.attitude_kp_rp * (desired_roll - roll) - tb.attitude_kd_rp * ang_b.x
            alpha_pitch = tb.attitude_kp_rp * (desired_pitch - pitch) - tb.attitude_kd_rp * ang_b.y
        alpha_yaw = tb.yaw_rate_kp * (command.yaw_rate_radps - ang_b.z)

        tau_roll_b = ixx_now * alpha_roll - surf_cfg.passive_angular_damping_nms_prad * ang_b.x
        tau_pitch_b = ixx_now * alpha_pitch - surf_cfg.passive_angular_damping_nms_prad * ang_b.y
        tau_yaw_b = izz_now * alpha_yaw

        max_tvc_rad = prop_cfg.tvc_max_gimbal_deg * _DEGREES_TO_RADIANS
        if self._filtered_thrust_n > 1500.0:
            lever_m = self._config.booster.geometry.com_z_wet_from_base_m
            effective_t = max(80000.0, self._filtered_thrust_n)
            cmd_tvc_pitch = max(
                -max_tvc_rad, min(max_tvc_rad, tau_pitch_b / (effective_t * lever_m))
            )
            cmd_tvc_yaw = max(
                -max_tvc_rad, min(max_tvc_rad, -tau_roll_b / (effective_t * lever_m))
            )
        else:
            cmd_tvc_pitch = 0.0
            cmd_tvc_yaw = 0.0

        tvc_alpha = min(1.0, dt / prop_cfg.tvc_servo_tau_s)
        self._tvc_pitch_rad += tvc_alpha * (cmd_tvc_pitch - self._tvc_pitch_rad)
        self._tvc_yaw_rad += tvc_alpha * (cmd_tvc_yaw - self._tvc_yaw_rad)

        # Actuate 4 Grid Fins (+X, +Y, -X, -Y) proportionally to pitch/roll/yaw demands
        # when unfolded; stowed fins remain locked flat at 0 deg deflection.
        max_fin_rad = surf_cfg.grid_fin_max_deflection_deg * _DEGREES_TO_RADIANS
        fin_eff = self._fins_progress
        fin_targets = (
            max(-max_fin_rad, min(max_fin_rad, (0.35 * alpha_roll + 0.25 * alpha_yaw) * fin_eff)),
            max(-max_fin_rad, min(max_fin_rad, (0.35 * alpha_pitch + 0.25 * alpha_yaw) * fin_eff)),
            max(-max_fin_rad, min(max_fin_rad, (-0.35 * alpha_roll + 0.25 * alpha_yaw) * fin_eff)),
            max(-max_fin_rad, min(max_fin_rad, (-0.35 * alpha_pitch + 0.25 * alpha_yaw) * fin_eff)),
        )
        fin_alpha = min(1.0, dt / surf_cfg.grid_fin_servo_tau_s)
        for idx, f_tgt in enumerate(fin_targets):
            self._grid_fins_rad[idx] += fin_alpha * (f_tgt - self._grid_fins_rad[idx])

        fx_w = (
            self._filtered_thrust_n * float(body_z_world[0])
            + aero_force_w[0]
            - surf_cfg.passive_linear_damping_ns_pm * vel_w.x
        )
        fy_w = (
            self._filtered_thrust_n * float(body_z_world[1])
            + aero_force_w[1]
            - surf_cfg.passive_linear_damping_ns_pm * vel_w.y
        )
        fz_w = (
            self._filtered_thrust_n * float(body_z_world[2])
            + aero_force_w[2]
            - surf_cfg.passive_linear_damping_ns_pm * vel_w.z
        )
        tau_w = rot_mat @ np.array([tau_roll_b, tau_pitch_b, tau_yaw_b], dtype=np.float64)

        return (
            np.array(
                [fx_w, fy_w, fz_w, float(tau_w[0]), float(tau_w[1]), float(tau_w[2])],
                dtype=np.float64,
            ),
            isp_s,
        )

    def _resolve_sas_target_vector_unlocked(self, state: BoosterState) -> np.ndarray:
        """Compute World ENU desired nose unit vector for the active KSP SAS hold mode."""
        mode = self._sas_mode
        if mode == "RADIAL_OUT":
            return np.array([0.0, 0.0, 1.0], dtype=np.float64)
        if mode == "RADIAL_IN":
            return np.array([0.0, 0.0, -1.0], dtype=np.float64)

        pos = state.pose.position
        vel = state.twist.linear
        v_vec = np.array([vel.x, vel.y, vel.z], dtype=np.float64)
        v_norm = float(np.linalg.norm(v_vec))

        if mode == "PROGRADE":
            return v_vec / v_norm if v_norm > 0.45 else np.array([0.0, 0.0, 1.0], dtype=np.float64)
        if mode == "RETROGRADE":
            return -v_vec / v_norm if v_norm > 0.45 else np.array([0.0, 0.0, 1.0], dtype=np.float64)
        if mode in ("NORMAL", "ANTINORMAL"):
            r_earth = np.array([pos.x, pos.y, pos.z + 6_371_000.0], dtype=np.float64)
            n_vec = np.cross(r_earth, v_vec) if v_norm > 0.45 else np.zeros(3, dtype=np.float64)
            n_norm = float(np.linalg.norm(n_vec))
            unit_n = (
                n_vec / n_norm if n_norm > 1e-3 else np.array([0.0, 1.0, 0.0], dtype=np.float64)
            )
            return unit_n if mode == "NORMAL" else -unit_n
        if mode == "TARGET_PAD":
            pad = self._config.landing_zone.landing_pad.center_m
            to_pad = np.array([pad[0] - pos.x, pad[1] - pos.y, pad[2] - pos.z], dtype=np.float64)
            d_norm = float(np.linalg.norm(to_pad))
            return (
                to_pad / d_norm if d_norm > 1.0 else np.array([0.0, 0.0, 1.0], dtype=np.float64)
            )
        return np.array([0.0, 0.0, 1.0], dtype=np.float64)

    def _build_propulsion_telemetry_unlocked(self, isp_s: float) -> PropulsionTelemetry:
        """Assemble immutable `PropulsionTelemetry` from instantaneous booster mass & TVC."""
        mass_cfg = self._config.booster.mass
        geom_cfg = self._config.booster.geometry
        total_mass = mass_cfg.dry_mass_kg + self._propellant_kg
        pct = (
            100.0 * self._propellant_kg / self._initial_propellant_kg
            if self._initial_propellant_kg > 0.0
            else 0.0
        )
        fill_frac = max(0.0, min(1.0, self._propellant_kg / mass_cfg.max_reentry_propellant_kg))
        com_z = geom_cfg.com_z_dry_from_base_m + fill_frac * (
            geom_cfg.com_z_wet_from_base_m - geom_cfg.com_z_dry_from_base_m
        )
        return PropulsionTelemetry(
            total_mass_kg=round(total_mass, 2),
            propellant_mass_kg=round(self._propellant_kg, 2),
            propellant_pct=round(max(0.0, min(100.0, pct)), 2),
            com_z_from_base_m=round(com_z, 3),
            throttle=round(self._throttle, 4),
            thrust_kn=round(self._filtered_thrust_n * 1e-3, 2),
            isp_s=round(isp_s, 2),
            tvc_pitch_deg=round(self._tvc_pitch_rad * _RADIANS_TO_DEGREES, 3),
            tvc_yaw_deg=round(self._tvc_yaw_rad * _RADIANS_TO_DEGREES, 3),
        )

    def _detect_leg_contacts_unlocked(self) -> tuple[bool, bool, bool, bool]:
        """Inspect active MuJoCo contacts to determine which of the 4 leg footpads touch LZ-1."""
        contacts = [False, False, False, False]
        for idx in range(int(self._data.ncon)):
            con = self._data.contact[idx]
            g1 = int(con.geom1)
            g2 = int(con.geom2)
            for leg_idx, foot_id in enumerate(self._leg_foot_geom_ids):
                if (g1 == foot_id and g2 in self._surface_geom_ids) or (
                    g2 == foot_id and g1 in self._surface_geom_ids
                ):
                    contacts[leg_idx] = True
        return (contacts[0], contacts[1], contacts[2], contacts[3])

    def _read_booster_state_unlocked(self) -> BoosterState:
        """Read current 6-DoF booster pose, twist, and height-above-pad (`agl_m`)."""
        qpos = self._data.qpos
        qvel = self._data.qvel
        qw = float(qpos[3])
        qx = float(qpos[4])
        qy = float(qpos[5])
        qz = float(qpos[6])
        q_norm = math.sqrt(qw * qw + qx * qx + qy * qy + qz * qz) or 1.0
        pos_z = float(qpos[2])
        agl_m = max(0.0, pos_z + self._foot_lowest_offset_m - self._pad_top_z_m)

        pose = Pose3D(
            position=Vector3(x=float(qpos[0]), y=float(qpos[1]), z=pos_z),
            orientation=EulerAngles.from_quaternion_wxyz(w=qw, x=qx, y=qy, z=qz),
            quaternion_wxyz=(qw / q_norm, qx / q_norm, qy / q_norm, qz / q_norm),
        )
        twist = Twist3D(
            linear=Vector3(x=float(qvel[0]), y=float(qvel[1]), z=float(qvel[2])),
            angular=Vector3(x=float(qvel[3]), y=float(qvel[4]), z=float(qvel[5])),
        )
        return BoosterState(
            sim_time_s=float(self._data.time),
            pose=pose,
            twist=twist,
            agl_m=round(agl_m, 4),
        )

    def read_booster_state(self) -> BoosterState:
        """Thread-safely read current kinematic `BoosterState`."""
        with self._state_lock:
            return self._read_booster_state_unlocked()

    def read_propulsion(self) -> PropulsionTelemetry:
        """Thread-safely read instantaneous propulsion, mass, and TVC telemetry."""
        with self._state_lock:
            return self._latest_propulsion

    def read_aerothermal(self) -> AeroThermalTelemetry:
        """Thread-safely read instantaneous Mach, dynamic pressure, heat flux, and plasma."""
        with self._state_lock:
            return self._latest_aero

    def read_control_surfaces(self) -> ControlSurfacesTelemetry:
        """Thread-safely read 4 Grid-Fin angles/deploy state, 4-leg state, and foot contacts."""
        with self._state_lock:
            if self._legs_progress >= 0.995:
                leg_state = LegDeploymentState.LOCKED
            elif self._legs_progress <= 0.005:
                leg_state = LegDeploymentState.STOWED
            else:
                leg_state = LegDeploymentState.DEPLOYING

            if self._fins_progress >= 0.995:
                fins_state = GridFinsDeploymentState.DEPLOYED
            elif self._fins_progress <= 0.005:
                fins_state = GridFinsDeploymentState.STOWED
            else:
                fins_state = GridFinsDeploymentState.DEPLOYING

            fins_deg = (
                round(self._grid_fins_rad[0] * _RADIANS_TO_DEGREES, 2),
                round(self._grid_fins_rad[1] * _RADIANS_TO_DEGREES, 2),
                round(self._grid_fins_rad[2] * _RADIANS_TO_DEGREES, 2),
                round(self._grid_fins_rad[3] * _RADIANS_TO_DEGREES, 2),
            )
            return ControlSurfacesTelemetry(
                grid_fins_deg=fins_deg,
                grid_fins_state=fins_state,
                grid_fins_deploy_progress=round(self._fins_progress, 4),
                legs_state=leg_state,
                legs_deploy_progress=round(self._legs_progress, 4),
                leg_contacts=self._detect_leg_contacts_unlocked(),
            )

    def read_imu(self) -> ImuSample:
        """Read simulated 6-axis accelerometer and gyroscope data from MuJoCo sensors."""
        with self._state_lock:
            accel_addr = int(self._model.sensor_adr[self._accel_sensor_id])
            gyro_addr = int(self._model.sensor_adr[self._gyro_sensor_id])
            accel = self._data.sensordata[accel_addr : accel_addr + 3].copy()
            gyro = self._data.sensordata[gyro_addr : gyro_addr + 3].copy()

            imu_cfg = self._config.sensors.imu
            if imu_cfg.noise_enabled or self._config.mission.enable_sensor_noise:
                accel += self._rng.normal(0.0, imu_cfg.accel_noise_std_mps2, size=3)
                gyro += self._rng.normal(0.0, imu_cfg.gyro_noise_std_radps, size=3)

        return ImuSample(
            linear_acceleration=Vector3(x=float(accel[0]), y=float(accel[1]), z=float(accel[2])),
            angular_velocity=Vector3(x=float(gyro[0]), y=float(gyro[1]), z=float(gyro[2])),
        )

    def read_radar_altimeter(self) -> RadarAltimeterSample:
        """Read downward belly radar altimeter slant-range measurement."""
        rad_cfg = self._config.sensors.radar_altimeter
        with self._state_lock:
            rad_addr = int(self._model.sensor_adr[self._radar_sensor_id])
            raw_dist = float(self._data.sensordata[rad_addr])
            noise = (
                float(self._rng.normal(0.0, rad_cfg.noise_std_m))
                if self._config.mission.enable_sensor_noise
                else 0.0
            )

        if raw_dist < _MUJOCO_RANGEFINDER_NO_HIT:
            return RadarAltimeterSample(distance_m=rad_cfg.max_range_m, valid=False)

        raw_dist += noise
        valid = rad_cfg.min_range_m <= raw_dist <= rad_cfg.max_range_m
        clamped = max(0.0, min(rad_cfg.max_range_m, raw_dist))
        return RadarAltimeterSample(distance_m=clamped, valid=valid)

    def _ensure_renderers_unlocked(self) -> None:
        """Lazily construct offscreen renderers for `interstage_cam` and `belly_cam`."""
        if self._interstage_renderer is None:
            self._interstage_renderer = mujoco.Renderer(
                self._model,
                height=self._config.sensors.interstage_camera.height_px,
                width=self._config.sensors.interstage_camera.width_px,
            )
            self._disable_expensive_render_flags(self._interstage_renderer)
        if self._belly_renderer is None:
            self._belly_renderer = mujoco.Renderer(
                self._model,
                height=self._config.sensors.belly_camera.height_px,
                width=self._config.sensors.belly_camera.width_px,
            )
            self._disable_expensive_render_flags(self._belly_renderer)

    @staticmethod
    def _disable_expensive_render_flags(renderer: mujoco.Renderer) -> None:
        """Disable software shadows, reflections, and haze for high-FPS OSMesa rendering."""
        flags = renderer.scene.flags
        flags[mujoco.mjtRndFlag.mjRND_SHADOW] = 0
        flags[mujoco.mjtRndFlag.mjRND_REFLECTION] = 0
        flags[mujoco.mjtRndFlag.mjRND_HAZE] = 0

    def render_camera_rgb(self, camera_id: CameraId) -> tuple[bytes, int, int]:
        """Render an RGB24 frame from `INTERSTAGE` or `BELLY` using a dedicated `MjData` copy."""
        with self._render_lock:
            self._ensure_renderers_unlocked()
            with self._state_lock:
                self._render_data.qpos[:] = self._data.qpos
                self._render_data.qvel[:] = self._data.qvel
                self._render_data.time = self._data.time

            mujoco.mj_forward(self._model, self._render_data)

            if camera_id is CameraId.INTERSTAGE:
                spec = self._config.sensors.interstage_camera
                renderer = self._interstage_renderer
            else:
                spec = self._config.sensors.belly_camera
                renderer = self._belly_renderer

            assert renderer is not None
            # Mute MuJoCo exhaust plume capsule during BELLY optical camera pass so engine
            # glare never obstructs downward LZ-1 pad vision during active burns.
            restore_plume = False
            prev_geom_alpha = 0.0
            prev_mat_alpha = 0.0
            plume_mat_id = -1
            if camera_id is CameraId.BELLY and self._plume_geom_id >= 0:
                prev_geom_alpha = float(self._model.geom_rgba[self._plume_geom_id, 3])
                plume_mat_id = int(self._model.geom_matid[self._plume_geom_id])
                if plume_mat_id >= 0:
                    prev_mat_alpha = float(self._model.mat_rgba[plume_mat_id, 3])
                    self._model.mat_rgba[plume_mat_id, 3] = 0.0
                self._model.geom_rgba[self._plume_geom_id, 3] = 0.0
                restore_plume = True
            try:
                renderer.update_scene(
                    self._render_data, camera=spec.name, scene_option=self._scene_option
                )
                pixels = renderer.render()
            finally:
                if restore_plume:
                    self._model.geom_rgba[self._plume_geom_id, 3] = prev_geom_alpha
                    if plume_mat_id >= 0:
                        self._model.mat_rgba[plume_mat_id, 3] = prev_mat_alpha
            return (pixels.tobytes(), spec.width_px, spec.height_px)

    def close(self) -> None:
        """Release MuJoCo offscreen OpenGL/OSMesa renderer contexts safely."""
        with self._render_lock:
            if self._interstage_renderer is not None:
                self._interstage_renderer.close()
                self._interstage_renderer = None
            if self._belly_renderer is not None:
                self._belly_renderer.close()
                self._belly_renderer = None
