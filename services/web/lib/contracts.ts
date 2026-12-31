/**
 * Strict TypeScript aerospace contracts mirroring `services/api/schemas.py`.
 * Every field name and SI unit matches the backend Pydantic v2 specification 1-to-1.
 */

export interface HealthResponse {
  status: string;
  service: string;
  sim_mode: "live" | "replay" | string;
  sim_core_reachable: boolean;
  mission_name: string;
  config_hash: string;
}

export interface PublicConfig {
  schema_version: string;
  config_hash: string;
  mission_name: string;
  phase: number;
  default_seed: number;
  sim_mode: "live" | "replay" | string;
  timing: {
    physics_dt_s: number;
    telemetry_rate_hz: number;
    camera_rate_hz: number;
    max_episode_duration_s: number;
    command_deadman_timeout_s: number;
  };
  testbench_control: {
    max_horizontal_vel_mps: number;
    max_vertical_vel_mps: number;
    max_yaw_rate_radps: number;
    default_speed_scale: number;
    min_speed_scale: number;
    max_speed_scale: number;
  };
  corridor_geofence: {
    min_x_m: number;
    max_x_m: number;
    min_y_m: number;
    max_y_m: number;
    min_z_m: number;
    max_z_m: number;
  };
  booster: {
    total_height_m: number;
    fuselage_radius_m: number;
    octaweb_height_m: number;
    interstage_height_m: number;
    nozzle_length_m: number;
    nozzle_exit_radius_m: number;
    com_z_wet_from_base_m: number;
    dry_mass_kg: number;
    initial_propellant_kg: number;
    max_thrust_sl_kn: number;
    tvc_max_gimbal_deg: number;
    grid_fin_z_from_com_m: number;
    grid_fin_span_m: number;
    grid_fin_chord_m: number;
    grid_fin_max_deflection_deg: number;
    leg_hinge_z_from_com_m: number;
    leg_hinge_radial_offset_m: number;
    leg_length_m: number;
    leg_deployed_angle_deg: number;
    leg_stowed_angle_deg: number;
    footpad_radius_m: number;
  };
  earth_map?: {
    site_label: string;
    origin_lat_deg: number;
    origin_lon_deg: number;
    local_extent_m: number;
    mid_extent_m?: number;
    regional_extent_m: number;
    peninsula_extent_m?: number;
    continental_extent_m?: number;
  };
  landing_pad: {
    name: string;
    radius_m: number;
    thickness_m: number;
    center_m: [number, number, number];
    landing_tolerance_radius_m: number;
    outer_ring_radius_ratio: number;
    inner_ring_radius_ratio: number;
    x_emblem_half_ratio: number;
    macro_marker_ids: number[];
    micro_marker_ids: number[];
    all_marker_ids: number[];
    macro_marker_offset_ratio: number;
    macro_marker_size_ratio: number;
    micro_marker_offset_ratio: number;
    micro_marker_size_ratio: number;
  };
  cameras: {
    interstage: { width_px: number; height_px: number; fovy_deg: number };
    belly: { width_px: number; height_px: number; fovy_deg: number };
  };
  avionics_bus: {
    nominal_bus_voltage_v: number;
    full_bus_voltage_v: number;
    min_bus_voltage_v: number;
    low_propellant_warning_pct: number;
    critical_propellant_pct: number;
  };
}

export interface Pose3D {
  x: number;
  y: number;
  z: number;
  agl_m: number;
  roll: number;
  pitch: number;
  yaw: number;
  qw: number;
  qx: number;
  qy: number;
  qz: number;
}

export interface Velocity3D {
  vx: number;
  vy: number;
  vz: number;
  wx: number;
  wy: number;
  wz: number;
}

export interface PropulsionData {
  total_mass_kg: number;
  propellant_mass_kg: number;
  propellant_pct: number;
  com_z_from_base_m: number;
  throttle: number;
  thrust_kn: number;
  isp_s: number;
  tvc_pitch_deg: number;
  tvc_yaw_deg: number;
  engine_config?: number;
  active_engines?: number;
  engine_out_index?: number | null;
  slosh_offset_m?: [number, number] | number[];
}

export interface AeroThermalData {
  mach: number;
  dynamic_pressure_kpa: number;
  air_density_kgpm3: number;
  aoa_retro_deg: number;
  aero_drag_kn: number;
  heat_flux_kwpm2: number;
  tps_temp_k: number;
  plasma_index: number;
  plasma_frequency_ghz?: number;
  plasma_blackout: boolean;
  g_load_axial: number;
  wind_enu_mps?: [number, number, number] | number[];
  wind_gust_mps?: number;
  soot_index?: number;
  prandtl_glauert_index?: number;
}

export interface ControlSurfacesData {
  grid_fins_deg: number[];
  grid_fins_state: "STOWED" | "DEPLOYING" | "DEPLOYED" | string;
  grid_fins_deploy_progress: number;
  legs_state: "STOWED" | "DEPLOYING" | "LOCKED" | string;
  legs_deploy_progress: number;
  leg_contacts: boolean[];
  rcs_thrusters?: number[];
  leg_crush_pct?: number[];
  crush_core_tripped?: boolean;
}

export interface OceanDeckData {
  target_pad: "LZ-1" | "ASDS-01" | string;
  sea_state: number;
  heave_m: number;
  roll_rad: number;
  pitch_rad: number;
  deck_z_m: number;
}

export interface UpperStageData {
  present: boolean;
  attached: boolean;
  x: number;
  y: number;
  z: number;
  qw: number;
  qx: number;
  qy: number;
  qz: number;
  mvac_throttle: number;
  fairing_sep_progress: number;
  stage2_mass_kg: number;
  payload_mass_kg: number;
  separation_dist_m: number;
  vx: number;
  vy: number;
  vz: number;
  altitude_m: number;
  g_load: number;
  propellant_pct: number;
  sat_deploy_progress: number;
  solar_deploy_progress: number;
}

export interface ImuData {
  ax: number;
  ay: number;
  az: number;
  gx: number;
  gy: number;
  gz: number;
}

export interface RadarAltimeterData {
  distance_m: number;
  valid: boolean;
}

export interface BoosterCommandPayload {
  vx_mps: number;
  vy_mps: number;
  vz_mps: number;
  yaw_rate_radps: number;
  throttle_cmd?: number;
}

export type SasMode =
  | "STABILITY"
  | "PROGRADE"
  | "RETROGRADE"
  | "NORMAL"
  | "ANTINORMAL"
  | "RADIAL_OUT"
  | "RADIAL_IN"
  | "TARGET_PAD";

export interface RangeSafetyFlags {
  fts_active: boolean;
  corridor_clamped: boolean;
  deadman_expired: boolean;
  propellant_depleted: boolean;
  propulsion_armed: boolean;
  attitude_override: boolean;
  sas_mode?: SasMode;
}

export interface AvionicsBusData {
  bus_voltage_v: number;
  bus_current_a: number;
  propellant_pct: number;
  low_propellant_warning: boolean;
  critical_propellant: boolean;
}

export interface PadFiducialSummary {
  marker_id: number;
  tier: "MACRO" | "MICRO" | string;
  center_px: [number, number];
  corners_px?: [number, number][];
  corner_count: number;
}

export interface LandingQualityData {
  classification: string;
  impact_vz_mps: number;
  tilt_deg: number;
  landing_error_m: number;
  on_pad: boolean;
  legs_locked: boolean;
  sim_time_s: number;
}

export interface PerformanceData {
  sim_rtf: number;
  physics_hz: number;
  camera_fps: number;
  jpeg_quality?: number;
  telemetry_encoding?: string;
}

export interface TelemetryFrame {
  run_id: string;
  seq: number;
  sim_time_s: number;
  wall_time_ms: number;
  mode: string;
  reentry_phase: string;
  recording: boolean;
  pose: Pose3D;
  velocity: Velocity3D;
  propulsion: PropulsionData;
  aerothermal: AeroThermalData;
  surfaces: ControlSurfacesData;
  imu: ImuData;
  radar_altimeter: RadarAltimeterData;
  avionics_bus: AvionicsBusData;
  command_applied: BoosterCommandPayload;
  safety: RangeSafetyFlags;
  last_landing: LandingQualityData | null;
  performance: PerformanceData;
  ocean_deck?: OceanDeckData;
  upper_stage?: UpperStageData | null;
  fiducials: PadFiducialSummary[];
}

export interface CameraFramePayload {
  camera_id: string;
  width_px: number;
  height_px: number;
  jpeg_b64: string;
}

/** Resolve an `<img>` src string from either a Blob object URL (MessagePack) or Base64 JPEG. */
export function cameraFrameSrc(frame: CameraFramePayload): string {
  if (frame.jpeg_b64.startsWith("blob:") || frame.jpeg_b64.startsWith("data:")) {
    return frame.jpeg_b64;
  }
  return `data:image/jpeg;base64,${frame.jpeg_b64}`;
}

export interface CameraBundle {
  run_id: string;
  seq: number;
  sim_time_s: number;
  interstage: CameraFramePayload;
  belly: CameraFramePayload;
  fiducials: PadFiducialSummary[];
}

export interface EpisodeSummary {
  run_id: string;
  schema_version: string;
  mission_name: string;
  seed: number;
  config_hash: string;
  created_at_utc: string;
  duration_s: number;
  sample_count: number;
  event_count: number;
  max_altitude_m: number;
  peak_mach: number;
  max_q_kpa: number;
  peak_heat_flux_kwpm2: number;
  propellant_remaining_kg: number;
  fts_triggered: boolean;
  vision_frames_with_lock: number;
  landing_classification: string | null;
  landing_impact_vz_mps: number | null;
  landing_error_m: number | null;
  landed_on_pad: boolean | null;
}

export interface AuditEvent {
  sim_time_s: number;
  wall_time_ms: number;
  event_type: string;
  message: string;
  payload: Record<string, string | number | boolean>;
}

export interface ReplayRow {
  seq: number;
  sim_time_s: number;
  wall_time_ms: number;
  mode: string;
  reentry_phase?: string;
  x: number;
  y: number;
  z: number;
  agl_m?: number;
  roll: number;
  pitch: number;
  yaw: number;
  qw?: number;
  qx?: number;
  qy?: number;
  qz?: number;
  vx: number;
  vy: number;
  vz: number;
  wx: number;
  wy: number;
  wz: number;
  total_mass_kg?: number;
  propellant_mass_kg?: number;
  propellant_pct?: number;
  com_z_from_base_m?: number;
  throttle?: number;
  thrust_kn?: number;
  isp_s?: number;
  tvc_pitch_deg?: number;
  tvc_yaw_deg?: number;
  engine_config?: number;
  active_engines?: number;
  engine_out_index?: number;
  slosh_x_m?: number;
  slosh_y_m?: number;
  mach?: number;
  dynamic_pressure_kpa?: number;
  air_density_kgpm3?: number;
  aoa_retro_deg?: number;
  aero_drag_kn?: number;
  heat_flux_kwpm2?: number;
  tps_temp_k?: number;
  plasma_index?: number;
  plasma_frequency_ghz?: number;
  plasma_blackout?: boolean;
  g_load_axial?: number;
  wind_e_mps?: number;
  wind_n_mps?: number;
  wind_u_mps?: number;
  wind_gust_mps?: number;
  soot_index?: number;
  prandtl_glauert_index?: number;
  grid_fins_json?: string;
  grid_fins_state?: string;
  grid_fins_deploy_progress?: number;
  legs_state?: string;
  legs_deploy_progress?: number;
  leg_contacts_json?: string;
  rcs_json?: string;
  leg_crush_json?: string;
  crush_core_tripped?: boolean;
  target_pad?: string;
  sea_state?: number;
  deck_heave_m?: number;
  deck_roll_rad?: number;
  deck_pitch_rad?: number;
  deck_z_m?: number;
  s2_present?: boolean;
  s2_attached?: boolean;
  s2_x?: number;
  s2_y?: number;
  s2_z?: number;
  s2_qw?: number;
  s2_qx?: number;
  s2_qy?: number;
  s2_qz?: number;
  s2_mvac_throttle?: number;
  s2_fairing_sep?: number;
  s2_mass_kg?: number;
  s2_payload_kg?: number;
  s2_sep_dist_m?: number;
  s2_vx?: number;
  s2_vy?: number;
  s2_vz?: number;
  s2_altitude_m?: number;
  s2_g_load?: number;
  s2_propellant_pct?: number;
  s2_sat_deploy?: number;
  s2_solar_deploy?: number;
  imu_ax: number;
  imu_ay: number;
  imu_az: number;
  imu_gx: number;
  imu_gy: number;
  imu_gz: number;
  radar_alt_m: number;
  radar_alt_valid: boolean;
  bus_voltage_v?: number;
  bus_current_a?: number;
  cmd_vx: number;
  cmd_vy: number;
  cmd_vz: number;
  cmd_yaw_rate: number;
  fts_active: boolean;
  propulsion_armed?: boolean;
  attitude_override?: boolean;
  corridor_clamped: boolean;
  fiducial_count: number;
  fiducial_ids_json: string;
}

export interface EpisodeDetail {
  summary: EpisodeSummary;
  telemetry: ReplayRow[];
  events: AuditEvent[];
}

/** Convert a flat Flight Data Recorder Parquet row into the unified `TelemetryFrame`. */
export function replayRowToTelemetryFrame(runId: string, row: ReplayRow): TelemetryFrame {
  let markerIds: number[] = [];
  let gridFins: number[] = [0, 0, 0, 0];
  let legContacts: boolean[] = [false, false, false, false];
  let rcsThrusters: number[] = [0, 0, 0, 0, 0, 0];
  let legCrushPct: number[] = [0, 0, 0, 0];

  try {
    const parsedIds: unknown = JSON.parse(row.fiducial_ids_json || "[]");
    if (Array.isArray(parsedIds)) {
      markerIds = parsedIds.filter((v): v is number => typeof v === "number");
    }
    const parsedFins: unknown = JSON.parse(row.grid_fins_json || "[0,0,0,0]");
    if (Array.isArray(parsedFins) && parsedFins.length === 4) {
      gridFins = parsedFins.map((v) => Number(v) || 0);
    }
    const parsedLegs: unknown = JSON.parse(row.leg_contacts_json || "[false,false,false,false]");
    if (Array.isArray(parsedLegs) && parsedLegs.length === 4) {
      legContacts = parsedLegs.map(Boolean);
    }
    if (row.rcs_json) {
      const parsedRcs: unknown = JSON.parse(row.rcs_json);
      if (Array.isArray(parsedRcs) && parsedRcs.length === 6) {
        rcsThrusters = parsedRcs.map((v) => Number(v) || 0);
      }
    }
    if (row.leg_crush_json) {
      const parsedCrush: unknown = JSON.parse(row.leg_crush_json);
      if (Array.isArray(parsedCrush) && parsedCrush.length === 4) {
        legCrushPct = parsedCrush.map((v) => Number(v) || 0);
      }
    }
  } catch {
    // Keep safe defaults
  }

  const propPct = row.propellant_pct ?? 100;
  const engOut =
    row.engine_out_index !== undefined && row.engine_out_index >= 0
      ? row.engine_out_index
      : null;

  return {
    run_id: runId,
    seq: row.seq,
    sim_time_s: row.sim_time_s,
    wall_time_ms: row.wall_time_ms,
    mode: row.mode,
    reentry_phase: row.reentry_phase ?? "TESTBENCH",
    recording: false,
    pose: {
      x: row.x,
      y: row.y,
      z: row.z,
      agl_m: row.agl_m ?? Math.max(0, row.z - 24.6),
      roll: row.roll,
      pitch: row.pitch,
      yaw: row.yaw,
      qw: row.qw ?? 1,
      qx: row.qx ?? 0,
      qy: row.qy ?? 0,
      qz: row.qz ?? 0,
    },
    velocity: {
      vx: row.vx,
      vy: row.vy,
      vz: row.vz,
      wx: row.wx,
      wy: row.wy,
      wz: row.wz,
    },
    propulsion: {
      total_mass_kg: row.total_mass_kg ?? 27000,
      propellant_mass_kg: row.propellant_mass_kg ?? 4800,
      propellant_pct: propPct,
      com_z_from_base_m: row.com_z_from_base_m ?? 18.4,
      throttle: row.throttle ?? 0,
      thrust_kn: row.thrust_kn ?? 0,
      isp_s: row.isp_s ?? 282,
      tvc_pitch_deg: row.tvc_pitch_deg ?? 0,
      tvc_yaw_deg: row.tvc_yaw_deg ?? 0,
      engine_config: row.engine_config ?? 1,
      active_engines: row.active_engines ?? row.engine_config ?? 1,
      engine_out_index: engOut,
      slosh_offset_m: [row.slosh_x_m ?? 0, row.slosh_y_m ?? 0],
    },
    aerothermal: {
      mach: row.mach ?? 0,
      dynamic_pressure_kpa: row.dynamic_pressure_kpa ?? 0,
      air_density_kgpm3: row.air_density_kgpm3 ?? 1.225,
      aoa_retro_deg: row.aoa_retro_deg ?? 0,
      aero_drag_kn: row.aero_drag_kn ?? 0,
      heat_flux_kwpm2: row.heat_flux_kwpm2 ?? 0,
      tps_temp_k: row.tps_temp_k ?? 293.15,
      plasma_index: row.plasma_index ?? 0,
      plasma_frequency_ghz: row.plasma_frequency_ghz ?? 0,
      plasma_blackout: row.plasma_blackout ?? false,
      g_load_axial: row.g_load_axial ?? 1.0,
      wind_enu_mps: [row.wind_e_mps ?? 0, row.wind_n_mps ?? 0, row.wind_u_mps ?? 0],
      wind_gust_mps: row.wind_gust_mps ?? 0,
      soot_index: row.soot_index ?? 0,
      prandtl_glauert_index: row.prandtl_glauert_index ?? 0,
    },
    surfaces: {
      grid_fins_deg: gridFins,
      grid_fins_state: row.grid_fins_state ?? "DEPLOYED",
      grid_fins_deploy_progress: row.grid_fins_deploy_progress ?? 1.0,
      legs_state: row.legs_state ?? "LOCKED",
      legs_deploy_progress: row.legs_deploy_progress ?? 1.0,
      leg_contacts: legContacts,
      rcs_thrusters: rcsThrusters,
      leg_crush_pct: legCrushPct,
      crush_core_tripped: row.crush_core_tripped ?? false,
    },
    imu: {
      ax: row.imu_ax,
      ay: row.imu_ay,
      az: row.imu_az,
      gx: row.imu_gx,
      gy: row.imu_gy,
      gz: row.imu_gz,
    },
    radar_altimeter: {
      distance_m: row.radar_alt_m,
      valid: row.radar_alt_valid,
    },
    avionics_bus: {
      bus_voltage_v: row.bus_voltage_v ?? 28.0,
      bus_current_a: row.bus_current_a ?? 0.0,
      propellant_pct: propPct,
      low_propellant_warning: propPct <= 20,
      critical_propellant: propPct <= 10,
    },
    command_applied: {
      vx_mps: row.cmd_vx,
      vy_mps: row.cmd_vy,
      vz_mps: row.cmd_vz,
      yaw_rate_radps: row.cmd_yaw_rate,
      throttle_cmd: row.throttle ?? 0,
    },
    safety: {
      fts_active: row.fts_active,
      corridor_clamped: row.corridor_clamped,
      deadman_expired: false,
      propellant_depleted: propPct <= 0,
      propulsion_armed: row.propulsion_armed ?? true,
      attitude_override: row.attitude_override ?? false,
      sas_mode: "STABILITY",
    },
    last_landing: null,
    performance: {
      sim_rtf: 1.0,
      physics_hz: 200,
      camera_fps: 0,
      jpeg_quality: 80,
      telemetry_encoding: "parquet",
    },
    ocean_deck: {
      target_pad: row.target_pad ?? (row.x > 60_000 ? "ASDS-01" : "LZ-1"),
      sea_state: row.sea_state ?? 2.4,
      heave_m: row.deck_heave_m ?? 0,
      roll_rad: row.deck_roll_rad ?? 0,
      pitch_rad: row.deck_pitch_rad ?? 0,
      deck_z_m: row.deck_z_m ?? 0.36,
    },
    upper_stage: row.s2_present
      ? {
          present: true,
          attached: Boolean(row.s2_attached),
          x: row.s2_x ?? row.x,
          y: row.s2_y ?? row.y,
          z: row.s2_z ?? row.z,
          qw: row.s2_qw ?? 1,
          qx: row.s2_qx ?? 0,
          qy: row.s2_qy ?? 0,
          qz: row.s2_qz ?? 0,
          mvac_throttle: row.s2_mvac_throttle ?? 0,
          fairing_sep_progress: row.s2_fairing_sep ?? 0,
          stage2_mass_kg: row.s2_mass_kg ?? 0,
          payload_mass_kg: row.s2_payload_kg ?? 0,
          separation_dist_m: row.s2_sep_dist_m ?? 0,
          vx: row.s2_vx ?? row.vx,
          vy: row.s2_vy ?? row.vy,
          vz: row.s2_vz ?? row.vz,
          altitude_m: row.s2_altitude_m ?? Math.max(0, row.s2_z ?? row.agl_m ?? 0),
          g_load: row.s2_g_load ?? 0,
          propellant_pct: row.s2_propellant_pct ?? 100,
          sat_deploy_progress: row.s2_sat_deploy ?? 0,
          solar_deploy_progress: row.s2_solar_deploy ?? 0,
        }
      : null,
    fiducials: markerIds.map((id) => ({
      marker_id: id,
      tier: id < 4 ? "MACRO" : "MICRO",
      center_px: [0, 0] as [number, number],
      corner_count: 4,
    })),
  };
}
