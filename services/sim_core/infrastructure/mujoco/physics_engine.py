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
    OceanDeckTelemetry,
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
from sim_core.infrastructure.aero.aerodynamics import CompressibleBoosterAeroModel
from sim_core.infrastructure.aero.aerothermal import AerothermalPlasmaModel
from sim_core.infrastructure.aero.atmosphere import AtmosphereSample, UsStandardAtmosphere1976
from sim_core.infrastructure.aero.propulsion import MassProperties, RocketPropulsionModel
from sim_core.infrastructure.mujoco.environment_models import (
    ASDS_OCISLY_CENTER_X_M,
    ASDS_OCISLY_CENTER_Y_M,
    CrushCoreLegModel,
    DrydenWindModel,
    EnvironmentSettings,
    FuelSloshModel,
    OceanDeckState,
    evaluate_asds_ocean_deck,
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
        # Sum child appendage body masses (nozzle + 4 grid fins + 4 landing legs) so the
        # MuJoCo rigid-body subtree mass equals `dry_mass_kg + propellant_kg` exactly.
        self._appendage_mass_kg = float(
            sum(
                self._model.body_mass[b_id]
                for b_id in range(self._model.nbody)
                if b_id != self._booster_body_id
                and int(self._model.body_parentid[b_id]) == self._booster_body_id
            )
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
        self._plume_mat_id = (
            int(self._model.geom_matid[self._plume_geom_id]) if self._plume_geom_id >= 0 else -1
        )
        self._accel_sensor_adr = int(self._model.sensor_adr[self._accel_sensor_id])
        self._gyro_sensor_adr = int(self._model.sensor_adr[self._gyro_sensor_id])
        self._radar_sensor_adr = int(self._model.sensor_adr[self._radar_sensor_id])
        # Pre-allocated scratch buffers for zero-allocation 200 Hz stepping
        self._wrench_buf = np.zeros(_WRENCH_DOF_COUNT, dtype=np.float64)
        self._contact_wrench_buf = np.zeros(_WRENCH_DOF_COUNT, dtype=np.float64)
        self._inertia_buf = np.zeros(3, dtype=np.float64)
        self._accel_w_buf = np.zeros(3, dtype=np.float64)
        self._tau_b_buf = np.zeros(3, dtype=np.float64)
        self._force_b_buf = np.zeros(3, dtype=np.float64)
        self._vel_air_b_buf = np.zeros(3, dtype=np.float64)
        self._last_plume_alpha: float = -1.0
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
        self._engine_config: int = 1
        self._engine_out_index: int | None = None
        self._env_settings = EnvironmentSettings()
        self._atmosphere = UsStandardAtmosphere1976(config.atmosphere.isa)
        self._propulsion_model = RocketPropulsionModel(
            booster_config=config.booster,
            sea_level_pressure_pa=config.atmosphere.isa.sea_level_pressure_pa,
        )
        self._aero_model = CompressibleBoosterAeroModel(
            aero_config=config.atmosphere.aerodynamics,
            booster_config=config.booster,
        )
        self._aerothermal_model = AerothermalPlasmaModel(
            atp_config=config.atmosphere.aerothermal_plasma,
            reference_area_m2=config.atmosphere.aerodynamics.reference_area_m2,
            gamma=config.atmosphere.isa.heat_capacity_ratio_gamma,
        )
        self._wind_model = DrydenWindModel(seed=config.mission.default_seed)
        self._slosh_model = FuelSloshModel()
        self._crush_core = CrushCoreLegModel()
        self._rcs_thrusters: list[float] = [0.0, 0.0, 0.0, 0.0, 0.0, 0.0]
        self._soot_index: float = 0.0
        self._slosh_offset_m: tuple[float, float] = (0.0, 0.0)
        self._prev_vel_w: tuple[float, float, float] = (0.0, 0.0, 0.0)
        self._asds_leg_contacts: tuple[bool, bool, bool, bool] = (False, False, False, False)
        self._ocean_deck_state: OceanDeckState = evaluate_asds_ocean_deck(
            0.0, self._env_settings.sea_state, self._env_settings.target_pad
        )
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
            self._wind_model.reset(seed)
            self._slosh_model.reset()
            self._crush_core.reset()
            self._aerothermal_model.reset()
            self._tps_temp_k = self._aerothermal_model.tps_temp_k
            self._rcs_thrusters = [0.0, 0.0, 0.0, 0.0, 0.0, 0.0]
            self._soot_index = 0.0
            self._slosh_offset_m = (0.0, 0.0)
            self._prev_vel_w = (0.0, 0.0, 0.0)
            self._asds_leg_contacts = (False, False, False, False)
            self._ocean_deck_state = evaluate_asds_ocean_deck(
                0.0, self._env_settings.sea_state, self._env_settings.target_pad
            )
            self._aerothermal_model.reset()
            self._tps_temp_k = self._aerothermal_model.tps_temp_k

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

    def set_engine_config(
        self, engine_config: int, engine_out_index: int | None = None
    ) -> None:
        """Configure active Merlin engine cluster (1 / 3 / 9) and optional engine-out index."""
        with self._state_lock:
            self._engine_config = engine_config if engine_config in (1, 3, 9) else 1
            if engine_out_index is not None and 0 <= engine_out_index <= 8:
                self._engine_out_index = engine_out_index
            else:
                self._engine_out_index = None

    def set_environment(
        self,
        wind_east_mps: float,
        wind_north_mps: float,
        wind_shear_scale: float = 1.0,
        turbulence_intensity: float = 0.35,
        sea_state: float = 2.4,
        target_pad: str = "LZ-1",
    ) -> None:
        """Update 3D Dryden wind shear, turbulence intensity, Atlantic sea state, and target pad."""
        with self._state_lock:
            self._env_settings = EnvironmentSettings(
                wind_east_mps=wind_east_mps,
                wind_north_mps=wind_north_mps,
                wind_shear_scale=wind_shear_scale,
                turbulence_intensity=turbulence_intensity,
                sea_state=sea_state,
                target_pad=target_pad,
            ).clamped()
            self._ocean_deck_state = evaluate_asds_ocean_deck(
                float(self._data.time),
                self._env_settings.sea_state,
                self._env_settings.target_pad,
            )

    def read_ocean_deck(self) -> OceanDeckTelemetry:
        """Thread-safely read synchronized 6-DoF Atlantic Ocean ASDS-01 barge pose."""
        with self._state_lock:
            od = self._ocean_deck_state
            return OceanDeckTelemetry(
                target_pad=od.target_pad,
                sea_state=od.sea_state,
                heave_m=od.heave_m,
                roll_rad=od.roll_rad,
                pitch_rad=od.pitch_rad,
                deck_z_m=od.deck_z_m,
            )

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
            self._slosh_model.reset()
            self._crush_core.reset()
            self._aerothermal_model.reset()
            self._tps_temp_k = self._aerothermal_model.tps_temp_k
            self._rcs_thrusters = [0.0, 0.0, 0.0, 0.0, 0.0, 0.0]
            self._soot_index = 0.0
            self._slosh_offset_m = (0.0, 0.0)
            self._prev_vel_w = velocity_xyz
            self._asds_leg_contacts = (False, False, False, False)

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
        """Advance 6-DoF booster physics, wind, ocean deck, slosh, RCS, crush-core, and mass."""
        with self._state_lock:
            return self._step_unlocked(command=command, propulsion_disabled=propulsion_disabled)

    def step_with_surfaces(
        self, command: BoosterCommand, propulsion_disabled: bool
    ) -> tuple[BoosterState, PropulsionTelemetry, ControlSurfacesTelemetry]:
        """Advance physics and return state, propulsion, and surfaces under a single lock."""
        with self._state_lock:
            next_state = self._step_unlocked(
                command=command, propulsion_disabled=propulsion_disabled
            )
            return (
                next_state,
                self._latest_propulsion,
                self._read_control_surfaces_unlocked(),
            )

    def _step_unlocked(
        self, command: BoosterCommand, propulsion_disabled: bool
    ) -> BoosterState:
        """Lock-held 200 Hz physics substep using pre-allocated wrench buffers."""
        dt = self._config.simulation.timing.physics_dt_s
        self._advance_leg_deployment_unlocked(dt)

        state = self._read_booster_state_unlocked()
        self._ocean_deck_state = evaluate_asds_ocean_deck(
            state.sim_time_s,
            self._env_settings.sea_state,
            self._env_settings.target_pad,
        )
        aero_snapshot, aero_force_w, grid_fin_torque_b, atm = (
            self._compute_aero_and_plasma_unlocked(state, dt)
        )
        self._latest_aero = aero_snapshot

        if propulsion_disabled or self._propellant_kg <= 0.0:
            self._filtered_thrust_n = 0.0
            self._throttle = 0.0
            self._tvc_pitch_rad *= 0.85
            self._tvc_yaw_rad *= 0.85
            rot_mat = self._data.xmat[self._booster_body_id].reshape(3, 3)
            rcs_tau_x = 0.0
            rcs_tau_y = 0.0
            rcs_tau_z = 0.0
            if state.agl_m > 5.0 and self._sas_mode != "STABILITY":
                rcs_tau_x, rcs_tau_y, rcs_tau_z = self._compute_glide_sas_unlocked(
                    state=state,
                    rot_mat=rot_mat,
                    dt=dt,
                )
            else:
                for idx in range(4):
                    self._grid_fins_rad[idx] *= 0.85
                self._rcs_thrusters[0] = 0.0
                self._rcs_thrusters[1] = 0.0
                self._rcs_thrusters[2] = 0.0
                self._rcs_thrusters[3] = 0.0
                self._rcs_thrusters[4] = 0.0
                self._rcs_thrusters[5] = 0.0
            self._tau_b_buf[0] = grid_fin_torque_b[0] + rcs_tau_x
            self._tau_b_buf[1] = grid_fin_torque_b[1] + rcs_tau_y
            self._tau_b_buf[2] = grid_fin_torque_b[2] + rcs_tau_z
            tau_aero_w = rot_mat @ self._tau_b_buf
            wrench = self._wrench_buf
            wrench[0] = aero_force_w[0]
            wrench[1] = aero_force_w[1]
            wrench[2] = aero_force_w[2]
            wrench[3] = float(tau_aero_w[0])
            wrench[4] = float(tau_aero_w[1])
            wrench[5] = float(tau_aero_w[2])
            isp_now = self._config.booster.propulsion.isp_sl_s
        else:
            wrench, isp_now = self._compute_tvc_and_propulsion_wrench_unlocked(
                state=state,
                command=command,
                aero_force_w=aero_force_w,
                grid_fin_torque_b=grid_fin_torque_b,
                atm=atm,
                dt=dt,
            )

        # Apply exact inverse-square planetary gravity relief (MuJoCo uses constant -g0 along Z)
        g_relief = self._atmosphere.standard_gravity_mps2 - atm.gravity_mps2
        if g_relief > 0.0:
            total_vehicle_mass = self._propulsion_model.compute_mass_properties(
                self._propellant_kg
            ).total_mass_kg
            wrench[2] += total_vehicle_mass * g_relief

        contact_wrench = self._compute_deck_and_crush_core_wrench_unlocked(state)
        wrench += contact_wrench

        self._apply_joint_actuators_unlocked()
        self._update_plume_visual_unlocked(self._throttle)
        self._data.xfrc_applied[self._booster_body_id] = wrench
        mujoco.mj_step(self._model, self._data)

        self._prev_vel_w = (
            state.twist.linear.x,
            state.twist.linear.y,
            state.twist.linear.z,
        )
        self._latest_propulsion = self._build_propulsion_telemetry_unlocked(isp_s=isp_now)
        return self._read_booster_state_unlocked()

    def _compute_glide_sas_unlocked(
        self,
        state: BoosterState,
        rot_mat: np.ndarray,
        dt: float,
    ) -> tuple[float, float, float]:
        """Stabilize engine-off atmospheric glide using 4 Grid Fins + cold-gas N2 RCS."""
        surf_cfg = self._config.booster.surfaces
        ang_b = state.twist.angular
        body_z_world = rot_mat[:, 2]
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

        max_slew = 0.85
        tgt_wx = max(-max_slew, min(max_slew, 1.8 * float(err_b[0])))
        tgt_wy = max(-max_slew, min(max_slew, 1.8 * float(err_b[1])))
        alpha_roll = 3.5 * (tgt_wx - ang_b.x)
        alpha_pitch = 3.5 * (tgt_wy - ang_b.y)
        alpha_yaw = -2.2 * ang_b.z

        # Steer deployed titanium grid fins proportionally to attitude rate demand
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

        # Cold-gas N2 RCS torque strictly bounded by configured thruster authority
        ixx_now = float(self._model.body_inertia[self._booster_body_id, 0])
        izz_now = float(self._model.body_inertia[self._booster_body_id, 2])
        rcs_py_max = surf_cfg.rcs_max_pitch_yaw_torque_nm
        rcs_roll_max = surf_cfg.rcs_max_roll_torque_nm
        rcs_tx = max(-rcs_py_max, min(rcs_py_max, ixx_now * alpha_roll))
        rcs_ty = max(-rcs_py_max, min(rcs_py_max, ixx_now * alpha_pitch))
        rcs_tz = max(-rcs_roll_max, min(rcs_roll_max, izz_now * alpha_yaw))

        p_norm = rcs_ty / max(1.0, rcs_py_max)
        y_norm = rcs_tx / max(1.0, rcs_py_max)
        r_norm = rcs_tz / max(1.0, rcs_roll_max)
        self._rcs_thrusters = [
            round(max(0.0, p_norm) if abs(p_norm) > 0.04 else 0.0, 3),
            round(max(0.0, -p_norm) if abs(p_norm) > 0.04 else 0.0, 3),
            round(max(0.0, y_norm) if abs(y_norm) > 0.04 else 0.0, 3),
            round(max(0.0, -y_norm) if abs(y_norm) > 0.04 else 0.0, 3),
            round(max(0.0, r_norm) if abs(r_norm) > 0.04 else 0.0, 3),
            round(max(0.0, -r_norm) if abs(r_norm) > 0.04 else 0.0, 3),
        ]
        return (rcs_tx, rcs_ty, rcs_tz)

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
        if abs(alpha - self._last_plume_alpha) < 1e-4:
            return
        self._last_plume_alpha = alpha
        self._model.geom_rgba[self._plume_geom_id, 3] = alpha
        if self._plume_mat_id >= 0:
            self._model.mat_rgba[self._plume_mat_id, 3] = alpha

    def _sync_mass_properties_unlocked(self) -> MassProperties:
        """Update MuJoCo booster body mass, axial CoM (`body_ipos`), and inertia at 200 Hz."""
        mp = self._propulsion_model.compute_mass_properties(self._propellant_kg)
        core_mass_kg = max(100.0, mp.total_mass_kg - self._appendage_mass_kg)
        self._model.body_mass[self._booster_body_id] = core_mass_kg
        self._model.body_ipos[self._booster_body_id, 2] = mp.com_z_shift_from_wet_m
        self._inertia_buf[0] = mp.ixx_iyy_kgm2
        self._inertia_buf[1] = mp.ixx_iyy_kgm2
        self._inertia_buf[2] = mp.izz_kgm2
        self._model.body_inertia[self._booster_body_id] = self._inertia_buf
        return mp

    def _compute_aero_and_plasma_unlocked(
        self, state: BoosterState, dt: float
    ) -> tuple[
        AeroThermalTelemetry,
        tuple[float, float, float],
        tuple[float, float, float],
        AtmosphereSample,
    ]:
        """Evaluate US-76 ISA, 3D Dryden wind shear, C1 compressible Mach 0-7 aero & plasma."""
        alt_m = max(0.0, state.pose.position.z)
        atm = self._atmosphere.sample(alt_m)
        rho = atm.density_kgpm3
        temp_k = atm.temperature_k
        sound_speed = atm.speed_of_sound_mps

        vel = state.twist.linear
        ang_b = state.twist.angular
        # 3D altitude-layered wind shear (0-15 km) + MIL-F-8785C Dryden turbulence & gusts
        wind_enu, wind_gust_mps = self._wind_model.step(
            alt_m=alt_m,
            airspeed_mps=vel.norm(),
            dt=dt,
            settings=self._env_settings,
        )
        # Only expose full wind force once airborne so stationary booster on pad doesn't slide.
        wind_scale = 1.0 if state.agl_m > 0.6 else 0.0
        v_air_x = vel.x - wind_enu[0] * wind_scale
        v_air_y = vel.y - wind_enu[1] * wind_scale
        v_air_z = vel.z - wind_enu[2] * wind_scale
        speed = math.sqrt(v_air_x * v_air_x + v_air_y * v_air_y + v_air_z * v_air_z)

        rot_mat = self._data.xmat[self._booster_body_id].reshape(3, 3)
        self._vel_air_b_buf[0] = v_air_x
        self._vel_air_b_buf[1] = v_air_y
        self._vel_air_b_buf[2] = v_air_z
        v_air_b = rot_mat.T @ self._vel_air_b_buf

        mp = self._propulsion_model.compute_mass_properties(self._propellant_kg)
        aero_eval = self._aero_model.evaluate(
            vel_air_body_mps=(float(v_air_b[0]), float(v_air_b[1]), float(v_air_b[2])),
            ang_vel_body_radps=(ang_b.x, ang_b.y, ang_b.z),
            air_density_kgpm3=rho,
            speed_of_sound_mps=sound_speed,
            com_z_from_base_m=mp.com_z_from_base_m,
            grid_fins_rad=(
                self._grid_fins_rad[0],
                self._grid_fins_rad[1],
                self._grid_fins_rad[2],
                self._grid_fins_rad[3],
            ),
            grid_fins_progress=self._fins_progress,
            include_cp_moment=self._config.mission.full_aero_moments,
        )
        mach = aero_eval.mach
        q_pa = aero_eval.dynamic_pressure_pa
        aoa_retro_deg = aero_eval.aoa_retro_deg
        drag_mag_n = aero_eval.total_aero_force_mag_n

        self._force_b_buf[0] = aero_eval.force_body_n[0]
        self._force_b_buf[1] = aero_eval.force_body_n[1]
        self._force_b_buf[2] = aero_eval.force_body_n[2]
        aero_force_w_arr = rot_mat @ self._force_b_buf
        drag_w = (
            float(aero_force_w_arr[0]),
            float(aero_force_w_arr[1]),
            float(aero_force_w_arr[2]),
        )
        fin_torque_b = aero_eval.torque_body_nm

        atp_eval = self._aerothermal_model.step(
            altitude_m=alt_m,
            air_density_kgpm3=rho,
            ambient_temp_k=temp_k,
            airspeed_mps=speed,
            mach=mach,
            vz_mps=vel.z,
            aoa_retro_deg=aoa_retro_deg,
            throttle=self._throttle,
            dt=dt,
        )
        self._tps_temp_k = atp_eval.tps_temp_k
        self._soot_index = atp_eval.soot_index

        total_mass = mp.total_mass_kg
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
                heat_flux_kwpm2=round(atp_eval.heat_flux_kwpm2, 3),
                tps_temp_k=round(atp_eval.tps_temp_k, 2),
                plasma_index=round(atp_eval.plasma_index, 4),
                plasma_frequency_ghz=round(atp_eval.plasma_frequency_ghz, 4),
                plasma_blackout=atp_eval.plasma_blackout,
                g_load_axial=round(g_load, 3),
                wind_enu_mps=(round(wind_enu[0], 2), round(wind_enu[1], 2), round(wind_enu[2], 2)),
                wind_gust_mps=round(wind_gust_mps, 2),
                soot_index=round(atp_eval.soot_index, 4),
                prandtl_glauert_index=round(atp_eval.prandtl_glauert_index, 4),
            ),
            drag_w,
            fin_torque_b,
            atm,
        )

    def _evaluate_aerothermal_unlocked(
        self, state: BoosterState, dt: float
    ) -> AeroThermalTelemetry:
        """Read initial aerothermal snapshot without mutating thermal history."""
        snap, _, _, _ = self._compute_aero_and_plasma_unlocked(state, dt)
        return snap

    def _active_engine_set_unlocked(self) -> set[int]:
        """Return the set of healthy active Merlin indices (0=center, 1..8=outer ring)."""
        if self._engine_config == 9:
            cluster = {0, 1, 2, 3, 4, 5, 6, 7, 8}
        elif self._engine_config == 3:
            cluster = {0, 1, 5}
        else:
            cluster = {0}
        if self._engine_out_index is not None and self._engine_out_index in cluster:
            cluster.remove(self._engine_out_index)
        return cluster

    def _compute_tvc_and_propulsion_wrench_unlocked(
        self,
        state: BoosterState,
        command: BoosterCommand,
        aero_force_w: tuple[float, float, float],
        grid_fin_torque_b: tuple[float, float, float],
        atm: AtmosphereSample,
        dt: float,
    ) -> tuple[np.ndarray, float]:
        """Compute 1/3/9 Merlin TVC thrust, engine-out asymmetry, sloshing, Grid Fins & N2 RCS."""
        tb = self._config.simulation.testbench_control
        prop_cfg = self._config.booster.propulsion
        surf_cfg = self._config.booster.surfaces

        mp = self._sync_mass_properties_unlocked()
        total_mass = mp.total_mass_kg
        active_engines = self._active_engine_set_unlocked()
        healthy_count = len(active_engines)
        _, _, max_thrust_n, isp_s = self._propulsion_model.ambient_performance(
            ambient_pressure_pa=atm.pressure_pa,
            healthy_engines=healthy_count,
        )
        enforce_floor = not self._config.mission.testbench_hover_assist

        yaw = state.pose.orientation.yaw
        roll = state.pose.orientation.roll
        pitch = state.pose.orientation.pitch
        vel_w = state.twist.linear
        ang_b = state.twist.angular

        desired_vel_w = command.to_world_linear_velocity(yaw_rad=yaw)
        legs_on_pad = any(self._detect_leg_contacts_unlocked())
        direct_throttle = command.throttle_cmd > 1e-4
        climb_assist = (not direct_throttle) and (command.vz_mps > 1e-4)
        engine_active = (direct_throttle or climb_assist) and healthy_count > 0

        if direct_throttle and healthy_count > 0:
            eval_prop = self._propulsion_model.evaluate_command(
                requested_throttle=command.throttle_cmd,
                ambient_pressure_pa=atm.pressure_pa,
                healthy_engines=healthy_count,
                propellant_kg=self._propellant_kg,
                enforce_throttle_floor=enforce_floor,
            )
            target_thrust_n = eval_prop.target_thrust_n
            pitch_frac = command.vx_mps / max(1.0, tb.max_horizontal_vel_mps)
            roll_frac = -command.vy_mps / max(1.0, tb.max_horizontal_vel_mps)
            desired_pitch = max(
                -tb.max_tilt_rad, min(tb.max_tilt_rad, pitch_frac * tb.max_tilt_rad)
            )
            desired_roll = max(
                -tb.max_tilt_rad, min(tb.max_tilt_rad, roll_frac * tb.max_tilt_rad)
            )
        elif climb_assist and healthy_count > 0:
            ax_des = tb.velocity_kp_xy * (desired_vel_w.x - vel_w.x)
            ay_des = tb.velocity_kp_xy * (desired_vel_w.y - vel_w.y)
            az_des = atm.gravity_mps2 + tb.velocity_kp_z * (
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
            raw_thrust_n = max(0.0, min(max_thrust_n, total_mass * max(0.0, az_des) / cos_tilt))
            raw_throttle = (raw_thrust_n / max_thrust_n) if max_thrust_n > 1.0 else 0.0
            eff_throttle = self._propulsion_model.apply_throttle_floor(raw_throttle, enforce_floor)
            target_thrust_n = eff_throttle * max_thrust_n
        else:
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
            spool_down_tau = min(0.025, prop_cfg.thrust_spool_tau_s)
            spool_alpha = min(1.0, dt / spool_down_tau)
            self._filtered_thrust_n += spool_alpha * (0.0 - self._filtered_thrust_n)
            if self._filtered_thrust_n < 1500.0:
                self._filtered_thrust_n = 0.0
        else:
            spool_alpha = min(1.0, dt / prop_cfg.thrust_spool_tau_s)
            self._filtered_thrust_n += spool_alpha * (target_thrust_n - self._filtered_thrust_n)

        self._throttle = (
            max(0.0, min(1.0, self._filtered_thrust_n / max_thrust_n))
            if max_thrust_n > 1.0
            else 0.0
        )
        if not engine_active and self._throttle < 0.015:
            self._filtered_thrust_n = 0.0
            self._throttle = 0.0

        # Deplete LOX/RP-1 propellant mass: dm/dt = -T / (Isp(P_a) * g0), cutting on FLAMEOUT
        if self._filtered_thrust_n > 1.0 and dt > 0.0:
            next_prop_kg, burned_kg, flameout = self._propulsion_model.deplete_propellant(
                propellant_kg=self._propellant_kg,
                thrust_n=self._filtered_thrust_n,
                isp_s=isp_s,
                dt=dt,
            )
            if flameout:
                # Scale final substep impulse strictly to remaining propellant (exact conservation)
                max_impulse_n = (burned_kg * isp_s * prop_cfg.standard_gravity_mps2) / dt
                self._filtered_thrust_n = min(self._filtered_thrust_n, max_impulse_n)
                self._propellant_kg = 0.0
                if max_impulse_n <= 1.0:
                    self._filtered_thrust_n = 0.0
                    self._throttle = 0.0
            else:
                self._propellant_kg = next_prop_kg
            mp = self._sync_mass_properties_unlocked()

        # Attitude torque allocation -> TVC gimbal + Grid Fins + Cold-Gas N2 RCS + Slosh + Engine-Out
        ixx_now = float(self._model.body_inertia[self._booster_body_id, 0])
        izz_now = float(self._model.body_inertia[self._booster_body_id, 2])
        rot_mat = self._data.xmat[self._booster_body_id].reshape(3, 3)
        body_z_world = rot_mat[:, 2]

        # Fuel Sloshing (LOX/RP-1 internal lateral oscillation & torque)
        inv_dt = 1.0 / max(1e-4, dt)
        self._accel_w_buf[0] = (vel_w.x - self._prev_vel_w[0]) * inv_dt
        self._accel_w_buf[1] = (vel_w.y - self._prev_vel_w[1]) * inv_dt
        self._accel_w_buf[2] = (
            (vel_w.z - self._prev_vel_w[2]) * inv_dt + prop_cfg.standard_gravity_mps2
        )
        accel_b = rot_mat.T @ self._accel_w_buf
        self._slosh_offset_m, slosh_torque_b = self._slosh_model.step(
            lat_accel_b_x=float(accel_b[0]),
            lat_accel_b_y=float(accel_b[1]),
            propellant_kg=self._propellant_kg,
            max_propellant_kg=self._config.booster.mass.max_reentry_propellant_kg,
            dt=dt,
        )

        # Asymmetric Engine-Out off-axis disturbance torque when an outer Merlin engine fails
        eng_out_tau_x = 0.0
        eng_out_tau_y = 0.0
        if (
            self._engine_out_index is not None
            and self._engine_out_index > 0
            and self._engine_config in (3, 9)
            and self._filtered_thrust_n > 1500.0
            and healthy_count > 0
        ):
            az = (self._engine_out_index - 1) * (math.pi / 4.0)
            r_ring = self._config.booster.geometry.fuselage_radius_m * 0.68
            f_single = self._filtered_thrust_n / healthy_count
            # Missing thrust at (r*cos(az), r*sin(az)) shifts net thrust opposite -> asymmetric torque
            eng_out_tau_x = -r_ring * math.sin(az) * f_single * 0.28
            eng_out_tau_y = r_ring * math.cos(az) * f_single * 0.28

        if self._sas_mode != "STABILITY":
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

        tau_roll_cmd = ixx_now * alpha_roll - surf_cfg.passive_angular_damping_nms_prad * ang_b.x
        tau_pitch_cmd = ixx_now * alpha_pitch - surf_cfg.passive_angular_damping_nms_prad * ang_b.y
        tau_yaw_cmd = izz_now * alpha_yaw

        max_tvc_rad = prop_cfg.tvc_max_gimbal_deg * _DEGREES_TO_RADIANS
        if self._filtered_thrust_n > 1500.0:
            lever_m = mp.com_z_from_base_m
            effective_t = max(80000.0, self._filtered_thrust_n)
            cmd_tvc_pitch = max(
                -max_tvc_rad,
                min(max_tvc_rad, (tau_pitch_cmd - eng_out_tau_y) / (effective_t * lever_m)),
            )
            cmd_tvc_yaw = max(
                -max_tvc_rad,
                min(max_tvc_rad, -(tau_roll_cmd - eng_out_tau_x) / (effective_t * lever_m)),
            )
        else:
            cmd_tvc_pitch = 0.0
            cmd_tvc_yaw = 0.0

        tvc_alpha = min(1.0, dt / prop_cfg.tvc_servo_tau_s)
        self._tvc_pitch_rad += tvc_alpha * (cmd_tvc_pitch - self._tvc_pitch_rad)
        self._tvc_yaw_rad += tvc_alpha * (cmd_tvc_yaw - self._tvc_yaw_rad)

        # Actuate 4 Grid Fins (+X, +Y, -X, -Y) proportionally to pitch/roll/yaw demands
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

        # Cold-Gas Nitrogen (N2) RCS Thruster Pulses at upper interstage (fires strongly during
        # engine-off vacuum flips, low-q attitude slews, or roll corrections)
        rcs_py_ref = max(12_000.0, surf_cfg.rcs_max_pitch_yaw_torque_nm)
        rcs_roll_ref = max(6_000.0, surf_cfg.rcs_max_roll_torque_nm)
        tvc_active_frac = 1.0 if self._filtered_thrust_n > 15_000.0 else 0.0
        rcs_weight = 1.0 if tvc_active_frac < 0.5 else 0.22
        rcs_pitch_norm = max(-1.0, min(1.0, (tau_pitch_cmd * rcs_weight) / rcs_py_ref))
        rcs_yaw_norm = max(-1.0, min(1.0, (tau_roll_cmd * rcs_weight) / rcs_py_ref))
        rcs_roll_norm = max(-1.0, min(1.0, tau_yaw_cmd / rcs_roll_ref))
        if legs_on_pad and not engine_active:
            self._rcs_thrusters = [0.0, 0.0, 0.0, 0.0, 0.0, 0.0]
        else:
            self._rcs_thrusters = [
                round(max(0.0, rcs_pitch_norm) if abs(rcs_pitch_norm) > 0.04 else 0.0, 3),
                round(max(0.0, -rcs_pitch_norm) if abs(rcs_pitch_norm) > 0.04 else 0.0, 3),
                round(max(0.0, rcs_yaw_norm) if abs(rcs_yaw_norm) > 0.04 else 0.0, 3),
                round(max(0.0, -rcs_yaw_norm) if abs(rcs_yaw_norm) > 0.04 else 0.0, 3),
                round(max(0.0, rcs_roll_norm) if abs(rcs_roll_norm) > 0.04 else 0.0, 3),
                round(max(0.0, -rcs_roll_norm) if abs(rcs_roll_norm) > 0.04 else 0.0, 3),
            ]

        # Full physical aerodynamic torque (aero damping, 4 grid fins and, for the `full` mission
        # profile, the shifting CP-CoM fuselage moment). No ad-hoc gain factor is applied.
        tau_roll_b = tau_roll_cmd + grid_fin_torque_b[0] + slosh_torque_b[0] + eng_out_tau_x
        tau_pitch_b = tau_pitch_cmd + grid_fin_torque_b[1] + slosh_torque_b[1] + eng_out_tau_y
        tau_yaw_b = tau_yaw_cmd + grid_fin_torque_b[2]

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
        self._tau_b_buf[0] = tau_roll_b
        self._tau_b_buf[1] = tau_pitch_b
        self._tau_b_buf[2] = tau_yaw_b
        tau_w = rot_mat @ self._tau_b_buf

        wrench = self._wrench_buf
        wrench[0] = fx_w
        wrench[1] = fy_w
        wrench[2] = fz_w
        wrench[3] = float(tau_w[0])
        wrench[4] = float(tau_w[1])
        wrench[5] = float(tau_w[2])
        return (wrench, isp_s)

    def _compute_deck_and_crush_core_wrench_unlocked(self, state: BoosterState) -> np.ndarray:
        """Compute 6-DoF Atlantic ASDS-01 dynamic barge contact + irreversible leg Crush-Core."""
        wrench = self._contact_wrench_buf
        wrench.fill(0.0)
        legs_locked = self._legs_progress >= 0.98
        od = self._ocean_deck_state

        # 1. Dynamic 6-DoF ASDS-01 ocean barge contact when operating 120 km offshore
        dx_barge = state.pose.position.x - ASDS_OCISLY_CENTER_X_M
        dy_barge = state.pose.position.y - ASDS_OCISLY_CENTER_Y_M
        asds_contacts = [False, False, False, False]
        if (
            self._env_settings.target_pad == "ASDS-01"
            and abs(dx_barge) <= 47.0
            and abs(dy_barge) <= 27.0
        ):
            # Evaluate each footpad world position against the moving tilted ASDS-01 deck plane
            total_f = np.zeros(3, dtype=np.float64)
            total_tau = np.zeros(3, dtype=np.float64)
            com_pos = np.array(
                [state.pose.position.x, state.pose.position.y, state.pose.position.z],
                dtype=np.float64,
            )
            vel_w = np.array(
                [state.twist.linear.x, state.twist.linear.y, state.twist.linear.z],
                dtype=np.float64,
            )
            for idx, foot_id in enumerate(self._leg_foot_geom_ids):
                fpos = self._data.geom_xpos[foot_id]
                fx_rel = float(fpos[0]) - ASDS_OCISLY_CENTER_X_M
                fy_rel = float(fpos[1]) - ASDS_OCISLY_CENTER_Y_M
                local_deck_z = od.deck_z_m - od.pitch_rad * fx_rel + od.roll_rad * fy_rel
                penetration = local_deck_z - (float(fpos[2]) - self._config.booster.landing_legs.footpad_radius_m)
                if penetration > 0.0:
                    asds_contacts[idx] = True
                    rel_vz = float(vel_w[2]) - od.heave_vel_mps
                    fn = max(0.0, 290_000.0 * penetration - 68_000.0 * rel_vz)
                    fx_fric = -28_000.0 * float(vel_w[0])
                    fy_fric = -28_000.0 * float(vel_w[1])
                    f_leg = np.array([fx_fric, fy_fric, fn], dtype=np.float64)
                    total_f += f_leg
                    total_tau += np.cross(fpos - com_pos, f_leg)
            wrench[:3] += total_f
            wrench[3:] += total_tau

        self._asds_leg_contacts = (
            asds_contacts[0],
            asds_contacts[1],
            asds_contacts[2],
            asds_contacts[3],
        )

        # 2. Irreversible honeycomb Crush-Core plastic absorption on hard impact (v_z > 2.2 m/s)
        contacts = self._detect_leg_contacts_unlocked()
        if any(contacts):
            deck_vz = od.heave_vel_mps if self._env_settings.target_pad == "ASDS-01" else 0.0
            rel_down_vz = max(0.0, deck_vz - state.twist.linear.z)
            plastic_fz = self._crush_core.evaluate_contact(
                leg_contacts=contacts,
                rel_downward_vz_mps=rel_down_vz,
                legs_locked=legs_locked,
            )
            wrench[2] += plastic_fz
        return wrench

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
            if self._env_settings.target_pad == "ASDS-01":
                pad = (ASDS_OCISLY_CENTER_X_M, ASDS_OCISLY_CENTER_Y_M, self._ocean_deck_state.deck_z_m)
            else:
                pad = self._config.landing_zone.landing_pad.center_m
            to_pad = np.array([pad[0] - pos.x, pad[1] - pos.y, pad[2] - pos.z], dtype=np.float64)
            d_norm = float(np.linalg.norm(to_pad))
            return (
                to_pad / d_norm if d_norm > 1.0 else np.array([0.0, 0.0, 1.0], dtype=np.float64)
            )
        return np.array([0.0, 0.0, 1.0], dtype=np.float64)

    def _build_propulsion_telemetry_unlocked(self, isp_s: float) -> PropulsionTelemetry:
        """Assemble immutable `PropulsionTelemetry` from instantaneous booster mass & TVC."""
        mp = self._propulsion_model.compute_mass_properties(self._propellant_kg)
        pct = (
            100.0 * self._propellant_kg / self._initial_propellant_kg
            if self._initial_propellant_kg > 0.0
            else 0.0
        )
        active_cnt = len(self._active_engine_set_unlocked())
        return PropulsionTelemetry(
            total_mass_kg=round(mp.total_mass_kg, 2),
            propellant_mass_kg=round(self._propellant_kg, 2),
            propellant_pct=round(max(0.0, min(100.0, pct)), 2),
            com_z_from_base_m=round(mp.com_z_from_base_m, 3),
            throttle=round(self._throttle, 4),
            thrust_kn=round(self._filtered_thrust_n * 1e-3, 2),
            isp_s=round(isp_s, 2),
            tvc_pitch_deg=round(self._tvc_pitch_rad * _RADIANS_TO_DEGREES, 3),
            tvc_yaw_deg=round(self._tvc_yaw_rad * _RADIANS_TO_DEGREES, 3),
            engine_config=self._engine_config,
            active_engines=active_cnt,
            engine_out_index=self._engine_out_index,
            slosh_offset_m=self._slosh_offset_m,
        )

    def _detect_leg_contacts_unlocked(self) -> tuple[bool, bool, bool, bool]:
        """Inspect active MuJoCo ground/LZ-1 contacts OR dynamic 6-DoF ASDS-01 deck contacts."""
        contacts = [
            self._asds_leg_contacts[0],
            self._asds_leg_contacts[1],
            self._asds_leg_contacts[2],
            self._asds_leg_contacts[3],
        ]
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
        """Read current 6-DoF booster pose, twist, and height-above-pad/deck (`agl_m`)."""
        qpos = self._data.qpos
        qvel = self._data.qvel
        qw = float(qpos[3])
        qx = float(qpos[4])
        qy = float(qpos[5])
        qz = float(qpos[6])
        q_norm = math.sqrt(qw * qw + qx * qx + qy * qy + qz * qz) or 1.0
        pos_z = float(qpos[2])
        ref_deck_z = (
            self._ocean_deck_state.deck_z_m
            if self._env_settings.target_pad == "ASDS-01"
            else self._pad_top_z_m
        )
        agl_m = max(0.0, pos_z + self._foot_lowest_offset_m - ref_deck_z)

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

    def _read_control_surfaces_unlocked(self) -> ControlSurfacesTelemetry:
        """Lock-held reader for 4 Grid-Fin angles/deploy state, 4-leg state, and foot contacts."""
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
            rcs_thrusters=(
                self._rcs_thrusters[0],
                self._rcs_thrusters[1],
                self._rcs_thrusters[2],
                self._rcs_thrusters[3],
                self._rcs_thrusters[4],
                self._rcs_thrusters[5],
            ),
            leg_crush_pct=self._crush_core.crush_pct,
            crush_core_tripped=self._crush_core.tripped,
        )

    def read_control_surfaces(self) -> ControlSurfacesTelemetry:
        """Thread-safely read 4 Grid-Fin angles/deploy state, 4-leg state, and foot contacts."""
        with self._state_lock:
            return self._read_control_surfaces_unlocked()

    def read_imu(self) -> ImuSample:
        """Read simulated 6-axis accelerometer and gyroscope data from MuJoCo sensors."""
        with self._state_lock:
            accel_addr = self._accel_sensor_adr
            gyro_addr = self._gyro_sensor_adr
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
            raw_dist = float(self._data.sensordata[self._radar_sensor_adr])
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

    def render_cameras_batch(
        self, include_belly: bool = True
    ) -> tuple[tuple[np.ndarray, int, int], tuple[np.ndarray, int, int] | None]:
        """Render INTERSTAGE (and optionally BELLY) using one shared `mj_forward` pass."""
        with self._render_lock:
            self._ensure_renderers_unlocked()
            with self._state_lock:
                self._render_data.qpos[:] = self._data.qpos
                self._render_data.qvel[:] = self._data.qvel
                self._render_data.time = self._data.time

            mujoco.mj_forward(self._model, self._render_data)

            inter_spec = self._config.sensors.interstage_camera
            assert self._interstage_renderer is not None
            self._interstage_renderer.update_scene(
                self._render_data, camera=inter_spec.name, scene_option=self._scene_option
            )
            inter_pixels = self._interstage_renderer.render()
            inter_out = (inter_pixels, inter_spec.width_px, inter_spec.height_px)

            if not include_belly:
                return (inter_out, None)

            belly_spec = self._config.sensors.belly_camera
            assert self._belly_renderer is not None
            restore_plume = False
            prev_geom_alpha = 0.0
            prev_mat_alpha = 0.0
            plume_mat_id = self._plume_mat_id
            if self._plume_geom_id >= 0:
                prev_geom_alpha = float(self._model.geom_rgba[self._plume_geom_id, 3])
                if plume_mat_id >= 0:
                    prev_mat_alpha = float(self._model.mat_rgba[plume_mat_id, 3])
                    self._model.mat_rgba[plume_mat_id, 3] = 0.0
                self._model.geom_rgba[self._plume_geom_id, 3] = 0.0
                restore_plume = True
            try:
                self._belly_renderer.update_scene(
                    self._render_data, camera=belly_spec.name, scene_option=self._scene_option
                )
                belly_pixels = self._belly_renderer.render()
            finally:
                if restore_plume:
                    self._model.geom_rgba[self._plume_geom_id, 3] = prev_geom_alpha
                    if plume_mat_id >= 0:
                        self._model.mat_rgba[plume_mat_id, 3] = prev_mat_alpha

            return (inter_out, (belly_pixels, belly_spec.width_px, belly_spec.height_px))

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
