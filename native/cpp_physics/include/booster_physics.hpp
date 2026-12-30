#pragma once

#include <algorithm>
#include <cmath>
#include <cstdint>

namespace booster {

inline constexpr double kPi = 3.14159265358979323846;
inline constexpr double kRadToDeg = 180.0 / kPi;
inline constexpr double kDegToRad = kPi / 180.0;
inline constexpr double kStefanBoltzmann = 5.670374419e-8;
inline constexpr double kBasePadDeckZM = 0.36;
inline constexpr double kEarthRadiusM = 6371000.0;

/** Static aerodynamic, ISA atmosphere, and aerothermal configuration (POD C-ABI). */
struct AeroConfigC {
    double sea_level_density_kgpm3;
    double scale_height_m;
    double sea_level_temperature_k;
    double heat_capacity_ratio_gamma;
    double specific_gas_constant_j_pkgk;

    double reference_area_m2;
    double subsonic_axial_cd;
    double transonic_peak_axial_cd;
    double supersonic_axial_cd;

    double grid_fin_span_m;
    double grid_fin_chord_m;
    double grid_fin_z_from_com_m;
    double fuselage_radius_m;

    double sutton_graves_k;
    double effective_blunt_radius_m;
    double srp_entry_burn_heat_attenuation;
    double tps_emissivity;
    double tps_thermal_mass_j_pk;
    double plasma_onset_heat_flux_kwpm2;
    double plasma_full_sheath_heat_flux_kwpm2;

    double standard_gravity_mps2;
};

/** Per-step instantaneous vehicle state for single-booster aerodynamic & thermal step. */
struct AeroInputC {
    double alt_m;
    double agl_m;
    double vel_x;
    double vel_y;
    double vel_z;
    double wind_x;
    double wind_y;
    double wind_z;
    /** Row-major 3x3 rotation matrix (body -> world ENU). */
    double rot_mat[9];
    double grid_fins_rad[4];
    double fins_progress;
    double throttle;
    double filtered_thrust_n;
    double total_mass_kg;
    double tps_temp_k;
    double soot_index;
    double dt;
};

/** Output forces, torques, updated thermal/soot states, and telemetry fields. */
struct AeroOutputC {
    double drag_w[3];
    double fin_torque_b[3];
    double mach;
    double dynamic_pressure_kpa;
    double air_density_kgpm3;
    double aoa_retro_deg;
    double aero_drag_kn;
    double heat_flux_kwpm2;
    double tps_temp_k;
    double plasma_index;
    int32_t plasma_blackout;
    double g_load_axial;
    double soot_index;
    double prandtl_glauert_index;
};

/** Mutable 2-axis propellant slosh state. */
struct SloshStateC {
    double offset_x_m;
    double offset_y_m;
    double vel_x;
    double vel_y;
};

/** Evaluated 6-DoF Atlantic Ocean ASDS-01 deck state. */
struct OceanDeckC {
    double heave_m;
    double heave_vel_mps;
    double roll_rad;
    double pitch_rad;
    double deck_z_m;
};

/**
 * Vectorized 6-DoF booster environment state layout (20 doubles per env) for
 * parallel multi-threaded RL / Monte Carlo rollouts without Python GIL:
 *   [0..2]   pos ENU (x, y, z) [m]
 *   [3..5]   vel ENU (vx, vy, vz) [m/s]
 *   [6..9]   attitude quaternion (qw, qx, qy, qz)
 *   [10..12] body angular velocity (wx, wy, wz) [rad/s]
 *   [13]     propellant_kg
 *   [14]     tps_temp_k
 *   [15]     soot_index
 *   [16]     u_turb (Dryden E)
 *   [17]     v_turb (Dryden N)
 *   [18]     w_turb (Dryden Z)
 *   [19]     sim_time_s
 */
inline constexpr int kBatchStateStride = 20;

/**
 * Vectorized action layout (6 doubles per env):
 *   [0] throttle [0..1]
 *   [1] tvc_pitch_rad [-0.26..0.26]
 *   [2] tvc_yaw_rad   [-0.26..0.26]
 *   [3] fin_roll_cmd  [-0.35..0.35]
 *   [4] fin_pitch_cmd [-0.35..0.35]
 *   [5] fin_yaw_cmd   [-0.35..0.35]
 */
inline constexpr int kBatchActionStride = 6;

/**
 * Vectorized diagnostics / reward observation layout (8 doubles per env):
 *   [0] mach
 *   [1] dynamic_pressure_kpa
 *   [2] heat_flux_kwpm2
 *   [3] plasma_index
 *   [4] g_load
 *   [5] tilt_deg
 *   [6] agl_m
 *   [7] done_flag (0 = active, 1 = soft_landing, 2 = hard_impact/crash)
 */
inline constexpr int kBatchObsStride = 8;

inline OceanDeckC evaluate_ocean_deck(double sim_time_s, double sea_state, bool is_asds) noexcept {
    const double ss = std::clamp(sea_state, 0.0, 5.0);
    const double t = std::max(0.0, sim_time_s);
    const double heave_amp = 0.28 * ss;

    constexpr double w1 = 0.67;
    constexpr double w2 = 1.09;
    constexpr double w3 = 1.63;
    const double heave_m = heave_amp * (
        0.58 * std::sin(w1 * t + 0.35) +
        0.29 * std::sin(w2 * t + 1.85) +
        0.13 * std::sin(w3 * t + 4.10)
    );
    const double heave_vel_mps = heave_amp * (
        0.58 * w1 * std::cos(w1 * t + 0.35) +
        0.29 * w2 * std::cos(w2 * t + 1.85) +
        0.13 * w3 * std::cos(w3 * t + 4.10)
    );

    const double roll_amp_rad = (1.10 * ss) * kDegToRad;
    const double pitch_amp_rad = (0.75 * ss) * kDegToRad;
    const double roll_rad = roll_amp_rad * (
        0.65 * std::sin(0.79 * t + 0.90) + 0.35 * std::sin(1.31 * t + 2.40)
    );
    const double pitch_rad = pitch_amp_rad * (
        0.62 * std::sin(0.61 * t + 1.45) + 0.38 * std::sin(1.17 * t + 3.25)
    );

    return OceanDeckC{
        heave_m,
        heave_vel_mps,
        roll_rad,
        pitch_rad,
        kBasePadDeckZM + (is_asds ? heave_m : 0.0),
    };
}

inline void step_slosh(
    SloshStateC& st,
    double lat_accel_b_x,
    double lat_accel_b_y,
    double propellant_kg,
    double max_propellant_kg,
    double dt,
    double out_torque_b[3]
) noexcept {
    constexpr double kOmegaN = 2.15;
    constexpr double kZeta = 0.24;
    constexpr double kMaxOffsetM = 0.42;
    constexpr double kSloshLeverZM = -4.2;

    if (propellant_kg <= 50.0 || max_propellant_kg <= 1.0 || dt <= 0.0) {
        st.offset_x_m *= 0.9;
        st.offset_y_m *= 0.9;
        out_torque_b[0] = 0.0;
        out_torque_b[1] = 0.0;
        out_torque_b[2] = 0.0;
        return;
    }

    const double fill_frac = std::clamp(propellant_kg / max_propellant_kg, 0.0, 1.0);
    const double slosh_activity = 4.0 * fill_frac * (1.0 - fill_frac);
    const double slosh_mass_kg = propellant_kg * 0.28 * slosh_activity;

    constexpr double wn2 = kOmegaN * kOmegaN;
    constexpr double damp = 2.0 * kZeta * kOmegaN;
    const double ex_x = std::clamp(lat_accel_b_x, -25.0, 25.0);
    const double ex_y = std::clamp(lat_accel_b_y, -25.0, 25.0);

    const double ax = -ex_x - damp * st.vel_x - wn2 * st.offset_x_m;
    const double ay = -ex_y - damp * st.vel_y - wn2 * st.offset_y_m;

    st.vel_x += ax * dt;
    st.vel_y += ay * dt;
    st.offset_x_m = std::clamp(st.offset_x_m + st.vel_x * dt, -kMaxOffsetM, kMaxOffsetM);
    st.offset_y_m = std::clamp(st.offset_y_m + st.vel_y * dt, -kMaxOffsetM, kMaxOffsetM);

    const double fx_slosh = slosh_mass_kg * (wn2 * st.offset_x_m + damp * st.vel_x);
    const double fy_slosh = slosh_mass_kg * (wn2 * st.offset_y_m + damp * st.vel_y);

    out_torque_b[0] = -kSloshLeverZM * fy_slosh;
    out_torque_b[1] = kSloshLeverZM * fx_slosh;
    out_torque_b[2] = 0.0;
}

inline void compute_aero_and_plasma(
    const AeroConfigC& cfg,
    const AeroInputC& inp,
    AeroOutputC& out
) noexcept {
    const double alt_m = std::max(0.0, inp.alt_m);
    const double rho = cfg.sea_level_density_kgpm3 * std::exp(-alt_m / cfg.scale_height_m);
    const double temp_k = std::max(
        216.65,
        cfg.sea_level_temperature_k - 0.0065 * std::min(11000.0, alt_m)
    );
    const double sound_speed = std::sqrt(
        cfg.heat_capacity_ratio_gamma * cfg.specific_gas_constant_j_pkgk * temp_k
    );

    const double wind_scale = inp.agl_m > 0.6 ? 1.0 : 0.0;
    const double v_air_x = inp.vel_x - inp.wind_x * wind_scale;
    const double v_air_y = inp.vel_y - inp.wind_y * wind_scale;
    const double v_air_z = inp.vel_z - inp.wind_z * wind_scale;
    const double speed = std::sqrt(v_air_x * v_air_x + v_air_y * v_air_y + v_air_z * v_air_z);
    const double mach = sound_speed > 0.0 ? speed / sound_speed : 0.0;
    const double q_pa = 0.5 * rho * speed * speed;

    double cd = cfg.supersonic_axial_cd;
    if (mach < 0.85) {
        cd = cfg.subsonic_axial_cd;
    } else if (mach < 1.30) {
        const double blend = (mach - 0.85) / 0.45;
        cd = cfg.subsonic_axial_cd + blend * (cfg.transonic_peak_axial_cd - cfg.subsonic_axial_cd);
    }

    const double drag_mag_n = q_pa * cd * cfg.reference_area_m2;
    out.fin_torque_b[0] = 0.0;
    out.fin_torque_b[1] = 0.0;
    out.fin_torque_b[2] = 0.0;

    double aoa_retro_deg = 0.0;
    if (speed > 1e-4) {
        const double inv_spd = -drag_mag_n / speed;
        out.drag_w[0] = v_air_x * inv_spd;
        out.drag_w[1] = v_air_y * inv_spd;
        out.drag_w[2] = v_air_z * inv_spd;

        // Column 2 of row-major 3x3 rot_mat is body +Z axis in world ENU
        const double bz_x = inp.rot_mat[2];
        const double bz_y = inp.rot_mat[5];
        const double bz_z = inp.rot_mat[8];
        const double retro_dot = -(bz_x * v_air_x + bz_y * v_air_y + bz_z * v_air_z) / speed;
        aoa_retro_deg = std::acos(std::clamp(retro_dot, -1.0, 1.0)) * kRadToDeg;

        if (inp.fins_progress > 0.05 && q_pa > 15.0) {
            // v_air_b = R^T * v_air_w
            const double vbx = inp.rot_mat[0] * v_air_x + inp.rot_mat[3] * v_air_y + inp.rot_mat[6] * v_air_z;
            const double vby = inp.rot_mat[1] * v_air_x + inp.rot_mat[4] * v_air_y + inp.rot_mat[7] * v_air_z;
            const double vbz = inp.rot_mat[2] * v_air_x + inp.rot_mat[5] * v_air_y + inp.rot_mat[8] * v_air_z;

            const double fin_area = cfg.grid_fin_span_m * cfg.grid_fin_chord_m;
            const double cl_alpha = mach < 0.9 ? 2.4 : (mach < 1.35 ? 3.1 : 1.85);
            const double lever_z = cfg.grid_fin_z_from_com_m;
            const double lever_r = cfg.fuselage_radius_m + 0.5 * cfg.grid_fin_span_m;
            const double q_eff = std::min(q_pa, 95000.0) * fin_area * cl_alpha * inp.fins_progress;

            const double abs_vbz = std::max(8.0, std::abs(vbz));
            const double aoa_x = std::atan2(vbx, abs_vbz);
            const double aoa_y = std::atan2(vby, abs_vbz);

            const double diff_roll_fin = 0.5 * (inp.grid_fins_rad[0] - inp.grid_fins_rad[2]);
            const double diff_pitch_fin = 0.5 * (inp.grid_fins_rad[1] - inp.grid_fins_rad[3]);
            const double common_yaw_fin = 0.25 * (
                inp.grid_fins_rad[0] + inp.grid_fins_rad[1] + inp.grid_fins_rad[2] + inp.grid_fins_rad[3]
            );

            out.fin_torque_b[0] = std::clamp(q_eff * lever_z * (diff_roll_fin - 0.18 * aoa_y), -480000.0, 480000.0);
            out.fin_torque_b[1] = std::clamp(q_eff * lever_z * (diff_pitch_fin + 0.18 * aoa_x), -480000.0, 480000.0);
            out.fin_torque_b[2] = std::clamp(q_eff * lever_r * 4.0 * common_yaw_fin, -180000.0, 180000.0);
        }
    } else {
        out.drag_w[0] = 0.0;
        out.drag_w[1] = 0.0;
        out.drag_w[2] = 0.0;
    }

    const bool is_tail_first_reentry = inp.vel_z < -25.0 && aoa_retro_deg < 80.0;
    const double srp_factor =
        (is_tail_first_reentry && inp.throttle > 0.2 && mach > 2.0)
            ? cfg.srp_entry_burn_heat_attenuation
            : 1.0;

    const double raw_q_dot_wpm2 =
        cfg.sutton_graves_k *
        std::sqrt(rho / cfg.effective_blunt_radius_m) *
        (speed * speed * speed) *
        srp_factor;
    const double q_dot_wpm2 = is_tail_first_reentry ? raw_q_dot_wpm2 : raw_q_dot_wpm2 * 0.05;
    const double q_dot_kwpm2 = q_dot_wpm2 * 1e-3;

    const double t4 = inp.tps_temp_k * inp.tps_temp_k;
    const double a4 = temp_k * temp_k;
    const double rad_cooling_wpm2 =
        cfg.tps_emissivity * kStefanBoltzmann * std::max(0.0, t4 * t4 - a4 * a4);
    const double net_heat_w = (q_dot_wpm2 - rad_cooling_wpm2) * cfg.reference_area_m2;
    const double next_tps_temp_k = std::max(
        temp_k,
        inp.tps_temp_k + (net_heat_w / cfg.tps_thermal_mass_j_pk) * inp.dt
    );

    double next_soot = inp.soot_index;
    if (inp.dt > 0.0 && is_tail_first_reentry) {
        const double heat_soot_rate = std::max(0.0, (q_dot_kwpm2 - 15.0) / 420.0) * 0.045;
        const double srp_soot_rate =
            (inp.throttle > 0.15 && mach > 1.15) ? (0.042 * inp.throttle) : 0.0;
        next_soot = std::min(1.0, next_soot + (heat_soot_rate + srp_soot_rate) * inp.dt);
    }

    const double dm = (mach - 1.0) / 0.055;
    const double pg_mach = std::exp(-0.5 * dm * dm);
    const double pg_alt = alt_m < 18000.0 ? std::exp(-alt_m / 7500.0) : 0.0;
    double pg_index = pg_mach * pg_alt;
    if (pg_index < 0.025) {
        pg_index = 0.0;
    }

    double plasma_idx = 0.0;
    if (is_tail_first_reentry && q_dot_kwpm2 > cfg.plasma_onset_heat_flux_kwpm2) {
        const double span = cfg.plasma_full_sheath_heat_flux_kwpm2 - cfg.plasma_onset_heat_flux_kwpm2;
        plasma_idx = std::min(1.0, (q_dot_kwpm2 - cfg.plasma_onset_heat_flux_kwpm2) / span);
    }

    const double g_load = inp.total_mass_kg > 0.0
        ? (inp.filtered_thrust_n + drag_mag_n) / (inp.total_mass_kg * cfg.standard_gravity_mps2)
        : 1.0;

    out.mach = mach;
    out.dynamic_pressure_kpa = q_pa * 1e-3;
    out.air_density_kgpm3 = rho;
    out.aoa_retro_deg = aoa_retro_deg;
    out.aero_drag_kn = drag_mag_n * 1e-3;
    out.heat_flux_kwpm2 = q_dot_kwpm2;
    out.tps_temp_k = next_tps_temp_k;
    out.plasma_index = plasma_idx;
    out.plasma_blackout = plasma_idx >= 0.45 ? 1 : 0;
    out.g_load_axial = g_load;
    out.soot_index = next_soot;
    out.prandtl_glauert_index = pg_index;
}

}  // namespace booster
