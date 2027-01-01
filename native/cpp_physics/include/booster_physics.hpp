#pragma once

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>

namespace booster {

inline constexpr double kPi = 3.14159265358979323846;
inline constexpr double kRadToDeg = 180.0 / kPi;
inline constexpr double kDegToRad = kPi / 180.0;
inline constexpr double kStefanBoltzmann = 5.670374419e-8;
inline constexpr double kBasePadDeckZM = 0.36;
inline constexpr int kUs76LayerCount = 7;

/** Static aerodynamic, US-76 atmosphere, propulsion, mass & plasma configuration (POD C-ABI v2). */
struct AeroConfigC {
    // 1976 US Standard Atmosphere reference constants
    double sea_level_pressure_pa;
    double sea_level_density_kgpm3;
    double scale_height_m;
    double sea_level_temperature_k;
    double heat_capacity_ratio_gamma;
    double specific_gas_constant_j_pkgk;
    double earth_mean_radius_m;
    double geopotential_earth_radius_m;
    double sutherland_beta_kg_m_s_k05;
    double sutherland_temp_k;
    double max_standard_altitude_m;
    double layer_base_geopot_m[kUs76LayerCount];
    double layer_lapse_kpm[kUs76LayerCount];

    // Compressible Mach 0-7 aerodynamic coefficients
    double reference_area_m2;
    double subsonic_axial_cd;
    double transonic_peak_axial_cd;
    double supersonic_axial_cd;
    double normal_force_cn_alpha_per_rad;

    // Booster geometry, mass & dynamic inertia
    double total_height_m;
    double fuselage_radius_m;
    double com_z_dry_from_base_m;
    double com_z_wet_from_base_m;
    double dry_mass_kg;
    double max_reentry_propellant_kg;
    double dry_inertia_ixx_iyy_kgm2;
    double dry_inertia_izz_kgm2;
    double wet_inertia_ixx_iyy_kgm2;
    double wet_inertia_izz_kgm2;

    // Pressure-dependent Merlin propulsion
    double max_thrust_sl_n;
    double max_thrust_vac_n;
    double isp_sl_s;
    double isp_vac_s;
    double standard_gravity_mps2;

    // Control surfaces
    double grid_fin_span_m;
    double grid_fin_chord_m;
    double grid_fin_z_from_com_m;

    // Aerothermal & shock-layer plasma constants (sourced from atmosphere.yaml)
    double sutton_graves_k;
    double effective_blunt_radius_m;
    double srp_entry_burn_heat_attenuation;
    double tps_emissivity;
    double tps_thermal_mass_j_pk;
    double plasma_onset_heat_flux_kwpm2;
    double plasma_full_sheath_heat_flux_kwpm2;
    double gps_l1_carrier_freq_ghz;
    double blackout_plasma_freq_threshold_ghz;
    double langmuir_ghz_per_sqrt_ne;
    double ionization_prefactor_m3;
    double ionization_activation_temp_k;
    double ionization_ref_density_kgpm3;
    double ionization_density_exponent;
    double ionization_min_stagnation_temp_k;
    double ionization_onset_mach;
    double ionization_full_mach;
    double real_gas_onset_temp_k;
    double real_gas_dissociation_coeff_per_k;
    double srp_wake_stagnation_temp_factor;

    // Mission aero moment flag (1 = full CP-CoM moment, 0 = fins_only)
    int32_t include_cp_moment;
};

/** US-76 atmospheric sample (POD C-ABI). */
struct Us76SampleC {
    double geometric_altitude_m;
    double geopotential_altitude_m;
    double temperature_k;
    double pressure_pa;
    double density_kgpm3;
    double dynamic_viscosity_pas;
    double speed_of_sound_mps;
    double gravity_mps2;
    int32_t layer_index;
};

/** Per-step instantaneous vehicle state for single-booster aerodynamic & thermal step. */
struct AeroInputC {
    double alt_m;
    double agl_m;
    double vel_x;
    double vel_y;
    double vel_z;
    double ang_vel_b_x;
    double ang_vel_b_y;
    double ang_vel_b_z;
    double wind_x;
    double wind_y;
    double wind_z;
    /** Row-major 3x3 rotation matrix (body -> world ENU). */
    double rot_mat[9];
    double grid_fins_rad[4];
    double fins_progress;
    double com_z_from_base_m;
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
    double grid_fin_only_torque_b[3];
    double mach;
    double dynamic_pressure_kpa;
    double air_density_kgpm3;
    double aoa_retro_deg;
    double axial_cd;
    double normal_cn;
    double cp_z_from_base_m;
    double aero_drag_kn;
    double heat_flux_kwpm2;
    double tps_temp_k;
    double plasma_index;
    double plasma_frequency_ghz;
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

/** Fritsch-Carlson C1-smooth monotone piecewise cubic Hermite spline (stack-allocated, zero heap). */
template <std::size_t N>
struct PchipCurve {
    std::array<double, N> x{};
    std::array<double, N> y{};
    std::array<double, N - 1> h{};
    std::array<double, N> d{};

    static double endpoint_slope(double h0, double h1, double del0, double del1) noexcept {
        const double slope = ((2.0 * h0 + h1) * del0 - h0 * del1) / (h0 + h1);
        if (slope * del0 <= 0.0) {
            return 0.0;
        }
        if (del0 * del1 <= 0.0 && std::abs(slope) > std::abs(3.0 * del0)) {
            return 3.0 * del0;
        }
        return slope;
    }

    static PchipCurve<N> build(
        const std::array<double, N>& xk,
        const std::array<double, N>& yk
    ) noexcept {
        PchipCurve<N> c;
        c.x = xk;
        c.y = yk;
        std::array<double, N - 1> delta{};
        for (std::size_t i = 0; i + 1 < N; ++i) {
            c.h[i] = xk[i + 1] - xk[i];
            delta[i] = (yk[i + 1] - yk[i]) / c.h[i];
        }
        if constexpr (N == 2) {
            c.d[0] = delta[0];
            c.d[1] = delta[0];
        } else {
            for (std::size_t k = 1; k + 1 < N; ++k) {
                if (delta[k - 1] * delta[k] > 0.0) {
                    const double w1 = 2.0 * c.h[k] + c.h[k - 1];
                    const double w2 = c.h[k] + 2.0 * c.h[k - 1];
                    c.d[k] = (w1 + w2) / (w1 / delta[k - 1] + w2 / delta[k]);
                } else {
                    c.d[k] = 0.0;
                }
            }
            c.d[0] = endpoint_slope(c.h[0], c.h[1], delta[0], delta[1]);
            c.d[N - 1] = endpoint_slope(c.h[N - 2], c.h[N - 3], delta[N - 2], delta[N - 3]);
        }
        return c;
    }

    double evaluate(double val) const noexcept {
        if (val <= x[0]) {
            return y[0];
        }
        if (val >= x[N - 1]) {
            return y[N - 1];
        }
        std::size_t idx = 0;
        while (idx + 2 < N && val > x[idx + 1]) {
            ++idx;
        }
        const double hk = h[idx];
        const double t = (val - x[idx]) / hk;
        const double t2 = t * t;
        const double t3 = t2 * t;
        const double h00 = 2.0 * t3 - 3.0 * t2 + 1.0;
        const double h10 = t3 - 2.0 * t2 + t;
        const double h01 = -2.0 * t3 + 3.0 * t2;
        const double h11 = t3 - t2;
        return h00 * y[idx] + h10 * hk * d[idx] + h01 * y[idx + 1] + h11 * hk * d[idx + 1];
    }
};

/** Precomputed US-76 layer bases + PCHIP aerodynamic tables (built once per batch or config). */
struct Phase1Tables {
    double base_h[kUs76LayerCount]{};
    double lapse[kUs76LayerCount]{};
    double base_t[kUs76LayerCount]{};
    double base_p[kUs76LayerCount]{};
    double top_temp_k = 186.946;
    double top_pressure_pa = 0.37338;
    double upper_scale_height_m = 5600.0;

    PchipCurve<9> ca_curve{};
    PchipCurve<8> cn_alpha_curve{};
    PchipCurve<8> z_cp_curve{};
    PchipCurve<8> fin_cl_curve{};

    static Phase1Tables from_config(const AeroConfigC& cfg) noexcept {
        Phase1Tables t;
        const double g0 = cfg.standard_gravity_mps2;
        const double r_gas = cfg.specific_gas_constant_j_pkgk;

        double t_curr = cfg.sea_level_temperature_k;
        double p_curr = cfg.sea_level_pressure_pa;
        double prev_h = cfg.layer_base_geopot_m[0];
        double prev_l = cfg.layer_lapse_kpm[0];

        for (int i = 0; i < kUs76LayerCount; ++i) {
            const double hb = cfg.layer_base_geopot_m[i];
            if (i > 0) {
                const double dh = hb - prev_h;
                const double t_next = t_curr + prev_l * dh;
                if (std::abs(prev_l) < 1e-12) {
                    p_curr = p_curr * std::exp(-g0 * dh / (r_gas * t_curr));
                } else {
                    const double exp_p = -g0 / (r_gas * prev_l);
                    p_curr = p_curr * std::pow(t_next / t_curr, exp_p);
                }
                t_curr = t_next;
            }
            t.base_h[i] = hb;
            t.lapse[i] = cfg.layer_lapse_kpm[i];
            t.base_t[i] = t_curr;
            t.base_p[i] = p_curr;
            prev_h = hb;
            prev_l = cfg.layer_lapse_kpm[i];
        }

        // Mesopause ceiling at max_standard_altitude_m (86 km geometric)
        const double z_top = cfg.max_standard_altitude_m;
        const double h_top = (cfg.geopotential_earth_radius_m * z_top) /
                             (cfg.geopotential_earth_radius_m + z_top);
        const int last = kUs76LayerCount - 1;
        const double dh_top = h_top - t.base_h[last];
        const double lb_top = t.lapse[last];
        if (std::abs(lb_top) < 1e-12) {
            t.top_temp_k = t.base_t[last];
            t.top_pressure_pa = t.base_p[last] * std::exp(-g0 * dh_top / (r_gas * t.base_t[last]));
        } else {
            t.top_temp_k = t.base_t[last] + lb_top * dh_top;
            const double exp_top = -g0 / (r_gas * lb_top);
            t.top_pressure_pa = t.base_p[last] * std::pow(t.top_temp_k / t.base_t[last], exp_top);
        }
        const double g_ratio_top = cfg.earth_mean_radius_m / (cfg.earth_mean_radius_m + z_top);
        const double g_top = g0 * g_ratio_top * g_ratio_top;
        t.upper_scale_height_m = (r_gas * t.top_temp_k) / g_top;

        // Build C1-smooth Mach 0-7 PCHIP aerodynamic curves matching aerodynamics.py exactly
        const double cd_sub = cfg.subsonic_axial_cd;
        const double cd_trans = cfg.transonic_peak_axial_cd;
        const double cd_sup = cfg.supersonic_axial_cd;
        t.ca_curve = PchipCurve<9>::build(
            {0.0, 0.55, 0.85, 1.05, 1.35, 2.0, 3.5, 5.0, 7.0},
            {
                cd_sub,
                cd_sub * 1.03,
                cd_sub + 0.35 * (cd_trans - cd_sub),
                cd_trans,
                cd_sup + 0.32 * (cd_trans - cd_sup),
                cd_sup * 1.04,
                cd_sup,
                cd_sup * 0.96,
                cd_sup * 0.93,
            }
        );

        const double cn_sub = cfg.normal_force_cn_alpha_per_rad;
        t.cn_alpha_curve = PchipCurve<8>::build(
            {0.0, 0.60, 0.90, 1.08, 1.40, 2.2, 4.0, 7.0},
            {
                cn_sub,
                cn_sub * 1.06,
                cn_sub * 1.22,
                cn_sub * 1.30,
                cn_sub * 1.12,
                cn_sub * 0.94,
                cn_sub * 0.84,
                cn_sub * 0.78,
            }
        );

        const double h_m = cfg.total_height_m;
        t.z_cp_curve = PchipCurve<8>::build(
            {0.0, 0.60, 0.90, 1.05, 1.35, 2.2, 4.0, 7.0},
            {
                0.555 * h_m,
                0.548 * h_m,
                0.515 * h_m,
                0.495 * h_m,
                0.522 * h_m,
                0.548 * h_m,
                0.562 * h_m,
                0.570 * h_m,
            }
        );

        t.fin_cl_curve = PchipCurve<8>::build(
            {0.0, 0.65, 0.95, 1.10, 1.45, 2.5, 4.5, 7.0},
            {2.35, 2.50, 2.95, 3.10, 2.35, 1.85, 1.55, 1.30}
        );

        return t;
    }

    Us76SampleC sample_us76(const AeroConfigC& cfg, double geometric_altitude_m) const noexcept {
        const double z = std::max(0.0, geometric_altitude_m);
        const double h_geopot = (cfg.geopotential_earth_radius_m * z) /
                                (cfg.geopotential_earth_radius_m + z);
        const double r_ratio = cfg.earth_mean_radius_m / (cfg.earth_mean_radius_m + z);
        const double g_local = cfg.standard_gravity_mps2 * r_ratio * r_ratio;

        double temp_k = 0.0;
        double pressure_pa = 0.0;
        int layer_idx = 0;

        if (z <= cfg.max_standard_altitude_m) {
            while (layer_idx + 1 < kUs76LayerCount && h_geopot >= base_h[layer_idx + 1]) {
                ++layer_idx;
            }
            const double dh = h_geopot - base_h[layer_idx];
            const double lb = lapse[layer_idx];
            const double tb = base_t[layer_idx];
            const double pb = base_p[layer_idx];
            if (std::abs(lb) < 1e-12) {
                temp_k = tb;
                pressure_pa = pb * std::exp(-cfg.standard_gravity_mps2 * dh /
                                            (cfg.specific_gas_constant_j_pkgk * tb));
            } else {
                temp_k = tb + lb * dh;
                const double exp_p = -cfg.standard_gravity_mps2 /
                                     (cfg.specific_gas_constant_j_pkgk * lb);
                pressure_pa = pb * std::pow(temp_k / tb, exp_p);
            }
        } else {
            const double dz_above = z - cfg.max_standard_altitude_m;
            temp_k = top_temp_k;
            pressure_pa = top_pressure_pa * std::exp(-dz_above / upper_scale_height_m);
            layer_idx = kUs76LayerCount - 1;
        }

        const double density =
            pressure_pa > 0.0 ? pressure_pa / (cfg.specific_gas_constant_j_pkgk * temp_k) : 0.0;
        const double t_pos = std::max(1.0, temp_k);
        const double viscosity =
            (cfg.sutherland_beta_kg_m_s_k05 * t_pos * std::sqrt(t_pos)) /
            (t_pos + cfg.sutherland_temp_k);
        const double sound_speed = std::sqrt(
            cfg.heat_capacity_ratio_gamma * cfg.specific_gas_constant_j_pkgk * temp_k
        );

        return Us76SampleC{
            z,
            h_geopot,
            temp_k,
            pressure_pa,
            density,
            viscosity,
            sound_speed,
            g_local,
            layer_idx,
        };
    }
};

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

/** Full Phase 1 US-76 + C1 PCHIP Mach 0-7 aero + CP shift + Sutton-Graves + Langmuir plasma f_p. */
inline void compute_aero_and_plasma_tables(
    const AeroConfigC& cfg,
    const Phase1Tables& tables,
    const AeroInputC& inp,
    AeroOutputC& out,
    Us76SampleC* out_atm = nullptr
) noexcept {
    const double alt_m = std::max(0.0, inp.alt_m);
    const Us76SampleC atm = tables.sample_us76(cfg, alt_m);
    if (out_atm != nullptr) {
        *out_atm = atm;
    }

    const double rho = atm.density_kgpm3;
    const double temp_k = atm.temperature_k;
    const double sound_speed = atm.speed_of_sound_mps;

    const double wind_scale = inp.agl_m > 0.6 ? 1.0 : 0.0;
    const double v_air_x = inp.vel_x - inp.wind_x * wind_scale;
    const double v_air_y = inp.vel_y - inp.wind_y * wind_scale;
    const double v_air_z = inp.vel_z - inp.wind_z * wind_scale;
    const double speed = std::sqrt(v_air_x * v_air_x + v_air_y * v_air_y + v_air_z * v_air_z);
    const double mach = sound_speed > 1.0 ? speed / sound_speed : 0.0;
    const double q_pa = 0.5 * rho * speed * speed;

    const double fin_prog = std::clamp(inp.fins_progress, 0.0, 1.0);
    const double cp_z = tables.z_cp_curve.evaluate(std::max(0.0, mach)) + 1.15 * fin_prog;

    double aoa_retro_deg = 0.0;
    double ca = tables.ca_curve.evaluate(std::max(0.0, mach));
    double cn = 0.0;
    double total_f_mag = 0.0;
    double total_fx_b = 0.0;
    double total_fy_b = 0.0;
    double total_fz_b = 0.0;
    double total_tx_b = 0.0;
    double total_ty_b = 0.0;
    double total_tz_b = 0.0;
    double tau_fin_x = 0.0;
    double tau_fin_y = 0.0;
    double tau_fin_z = 0.0;

    if (speed > 1e-4 && q_pa > 1e-6) {
        // v_air_b = R^T * v_air_w
        const double vbx = inp.rot_mat[0] * v_air_x + inp.rot_mat[3] * v_air_y + inp.rot_mat[6] * v_air_z;
        const double vby = inp.rot_mat[1] * v_air_x + inp.rot_mat[4] * v_air_y + inp.rot_mat[7] * v_air_z;
        const double vbz = inp.rot_mat[2] * v_air_x + inp.rot_mat[5] * v_air_y + inp.rot_mat[8] * v_air_z;

        const double cos_retro = std::clamp(-vbz / speed, -1.0, 1.0);
        aoa_retro_deg = std::acos(cos_retro) * kRadToDeg;

        const double v_lat = std::hypot(vbx, vby);
        const double alpha_total = std::atan2(v_lat, std::abs(vbz));

        ca = tables.ca_curve.evaluate(std::max(0.0, mach)) * (0.72 + 0.28 * std::abs(std::cos(alpha_total)));
        const double cn_alpha = tables.cn_alpha_curve.evaluate(std::max(0.0, mach));
        const double sin_a = std::sin(alpha_total);
        const double cos_a = std::cos(alpha_total);
        cn = cn_alpha * sin_a * std::abs(cos_a) + 1.15 * sin_a * std::abs(sin_a);

        const double q_s = q_pa * cfg.reference_area_m2;
        const double fz_body = std::abs(vbz) > 1e-4 ? -std::copysign(q_s * ca, vbz) : 0.0;
        double fx_body = 0.0;
        double fy_body = 0.0;
        if (v_lat > 1e-5) {
            const double fn_mag = q_s * cn;
            fx_body = -fn_mag * (vbx / v_lat);
            fy_body = -fn_mag * (vby / v_lat);
        }

        const double com_z = inp.com_z_from_base_m > 0.1 ? inp.com_z_from_base_m : cfg.com_z_wet_from_base_m;
        const double dz_cp = cp_z - com_z;
        const double tau_cp_x = cfg.include_cp_moment != 0 ? (-dz_cp * fy_body) : 0.0;
        const double tau_cp_y = cfg.include_cp_moment != 0 ? (dz_cp * fx_body) : 0.0;

        const double aero_damp_coeff =
            (q_s * cfg.total_height_m * cfg.total_height_m) / (2.0 * std::max(15.0, speed));
        const double tau_damp_x = -0.085 * aero_damp_coeff * inp.ang_vel_b_x;
        const double tau_damp_y = -0.085 * aero_damp_coeff * inp.ang_vel_b_y;
        const double tau_damp_z = -0.012 * aero_damp_coeff * inp.ang_vel_b_z;

        double fin_fx = 0.0;
        double fin_fy = 0.0;
        if (fin_prog > 0.05 && q_pa > 1.0) {
            const double fin_area = cfg.grid_fin_span_m * cfg.grid_fin_chord_m;
            const double cl_delta = tables.fin_cl_curve.evaluate(std::max(0.0, mach));
            const double q_fin = std::min(q_pa, 120000.0) * fin_area * cl_delta * fin_prog;
            const double fin_z_from_base = cfg.com_z_wet_from_base_m + cfg.grid_fin_z_from_com_m;
            const double lever_z = fin_z_from_base - com_z;
            const double lever_r = cfg.fuselage_radius_m + 0.5 * cfg.grid_fin_span_m;

            const double diff_roll_fin = 0.5 * (inp.grid_fins_rad[0] - inp.grid_fins_rad[2]);
            const double diff_pitch_fin = 0.5 * (inp.grid_fins_rad[1] - inp.grid_fins_rad[3]);
            const double common_yaw_fin = 0.25 * (
                inp.grid_fins_rad[0] + inp.grid_fins_rad[1] + inp.grid_fins_rad[2] + inp.grid_fins_rad[3]
            );

            fin_fx = q_fin * 2.0 * diff_pitch_fin;
            fin_fy = -q_fin * 2.0 * diff_roll_fin;
            tau_fin_x = std::clamp(q_fin * lever_z * diff_roll_fin, -650000.0, 650000.0);
            tau_fin_y = std::clamp(q_fin * lever_z * diff_pitch_fin, -650000.0, 650000.0);
            tau_fin_z = std::clamp(q_fin * lever_r * 4.0 * common_yaw_fin, -220000.0, 220000.0);
        }

        total_fx_b = fx_body + fin_fx;
        total_fy_b = fy_body + fin_fy;
        total_fz_b = fz_body;

        total_tx_b = tau_cp_x + tau_damp_x + tau_fin_x;
        total_ty_b = tau_cp_y + tau_damp_y + tau_fin_y;
        total_tz_b = tau_damp_z + tau_fin_z;

        total_f_mag = std::sqrt(
            total_fx_b * total_fx_b + total_fy_b * total_fy_b + total_fz_b * total_fz_b
        );
    }

    // World aerodynamic force = R * F_body
    out.drag_w[0] = inp.rot_mat[0] * total_fx_b + inp.rot_mat[1] * total_fy_b + inp.rot_mat[2] * total_fz_b;
    out.drag_w[1] = inp.rot_mat[3] * total_fx_b + inp.rot_mat[4] * total_fy_b + inp.rot_mat[5] * total_fz_b;
    out.drag_w[2] = inp.rot_mat[6] * total_fx_b + inp.rot_mat[7] * total_fy_b + inp.rot_mat[8] * total_fz_b;

    out.fin_torque_b[0] = total_tx_b;
    out.fin_torque_b[1] = total_ty_b;
    out.fin_torque_b[2] = total_tz_b;
    out.grid_fin_only_torque_b[0] = tau_fin_x;
    out.grid_fin_only_torque_b[1] = tau_fin_y;
    out.grid_fin_only_torque_b[2] = tau_fin_z;

    // Sutton-Graves convective heating + SRP plume-shock attenuation
    const bool is_tail_first_reentry = inp.vel_z < -25.0 && aoa_retro_deg < 80.0;
    const bool srp_active = is_tail_first_reentry && inp.throttle > 0.20 && mach > 2.0;
    double srp_factor = 1.0;
    if (srp_active) {
        const double throttle_frac = std::clamp((inp.throttle - 0.20) / 0.80, 0.0, 1.0);
        srp_factor = 1.0 - throttle_frac * (1.0 - cfg.srp_entry_burn_heat_attenuation);
    }

    const double raw_q_dot_wpm2 =
        cfg.sutton_graves_k *
        std::sqrt(std::max(0.0, rho) / cfg.effective_blunt_radius_m) *
        (speed * speed * speed) *
        srp_factor;
    const double q_dot_wpm2 = is_tail_first_reentry ? raw_q_dot_wpm2 : raw_q_dot_wpm2 * 0.05;
    const double q_dot_kwpm2 = q_dot_wpm2 * 1e-3;

    double next_tps_temp_k = inp.tps_temp_k;
    double next_soot = inp.soot_index;
    if (inp.dt > 0.0) {
        const double t2 = inp.tps_temp_k * inp.tps_temp_k;
        const double a2 = temp_k * temp_k;
        const double rad_cooling_wpm2 =
            cfg.tps_emissivity * kStefanBoltzmann * std::max(0.0, t2 * t2 - a2 * a2);
        const double net_heat_w = (q_dot_wpm2 - rad_cooling_wpm2) * cfg.reference_area_m2;
        next_tps_temp_k = std::max(
            temp_k,
            inp.tps_temp_k + (net_heat_w / cfg.tps_thermal_mass_j_pk) * inp.dt
        );
        if (is_tail_first_reentry) {
            const double heat_soot_rate = std::max(0.0, (q_dot_kwpm2 - 15.0) / 420.0) * 0.045;
            const double srp_soot_rate =
                (inp.throttle > 0.15 && mach > 1.15) ? (0.042 * inp.throttle) : 0.0;
            next_soot = std::min(1.0, next_soot + (heat_soot_rate + srp_soot_rate) * inp.dt);
        }
    }

    // Post-shock stagnation temperature T0, Saha electron density n_e, and Langmuir frequency f_p
    const double t_ideal = temp_k * (1.0 + 0.5 * (cfg.heat_capacity_ratio_gamma - 1.0) * mach * mach);
    const double excess = std::max(0.0, t_ideal - cfg.real_gas_onset_temp_k);
    double t0_k = temp_k + (t_ideal - temp_k) / (1.0 + cfg.real_gas_dissociation_coeff_per_k * excess);
    if (srp_active) {
        t0_k = temp_k + (t0_k - temp_k) * cfg.srp_wake_stagnation_temp_factor;
    }
    t0_k = std::max(temp_k, t0_k);

    double ne_m3 = 0.0;
    if (
        is_tail_first_reentry &&
        mach >= cfg.ionization_onset_mach &&
        t0_k >= cfg.ionization_min_stagnation_temp_k &&
        rho > 1e-9
    ) {
        const double rho_term = std::pow(
            rho / cfg.ionization_ref_density_kgpm3,
            cfg.ionization_density_exponent
        );
        const double boltzmann = std::exp(-cfg.ionization_activation_temp_k / t0_k);
        const double taper_span = cfg.ionization_full_mach - cfg.ionization_onset_mach;
        const double mach_taper = std::clamp((mach - cfg.ionization_onset_mach) / taper_span, 0.0, 1.0);
        ne_m3 = cfg.ionization_prefactor_m3 * rho_term * boltzmann * mach_taper;
    }
    const double fp_ghz = ne_m3 > 0.0 ? cfg.langmuir_ghz_per_sqrt_ne * std::sqrt(ne_m3) : 0.0;
    const bool blackout = fp_ghz >= cfg.blackout_plasma_freq_threshold_ghz;

    double plasma_idx = 0.0;
    if (is_tail_first_reentry) {
        const double fp_norm = std::clamp(
            (fp_ghz - 0.25) / (2.5 * cfg.gps_l1_carrier_freq_ghz), 0.0, 1.0
        );
        double q_norm = 0.0;
        if (q_dot_kwpm2 > cfg.plasma_onset_heat_flux_kwpm2) {
            const double span = cfg.plasma_full_sheath_heat_flux_kwpm2 - cfg.plasma_onset_heat_flux_kwpm2;
            q_norm = std::min(1.0, (q_dot_kwpm2 - cfg.plasma_onset_heat_flux_kwpm2) / span);
        }
        plasma_idx = std::max(fp_norm, q_norm);
    }

    const double dm = (mach - 1.0) / 0.055;
    const double pg_mach = std::exp(-0.5 * dm * dm);
    const double pg_alt = alt_m < 18000.0 ? std::exp(-alt_m / 7500.0) : 0.0;
    double pg_index = pg_mach * pg_alt;
    if (pg_index < 0.025) {
        pg_index = 0.0;
    }

    const double g_load = inp.total_mass_kg > 0.0
        ? (inp.filtered_thrust_n + total_f_mag) / (inp.total_mass_kg * cfg.standard_gravity_mps2)
        : 1.0;

    out.mach = mach;
    out.dynamic_pressure_kpa = q_pa * 1e-3;
    out.air_density_kgpm3 = rho;
    out.aoa_retro_deg = aoa_retro_deg;
    out.axial_cd = ca;
    out.normal_cn = cn;
    out.cp_z_from_base_m = cp_z;
    out.aero_drag_kn = total_f_mag * 1e-3;
    out.heat_flux_kwpm2 = q_dot_kwpm2;
    out.tps_temp_k = next_tps_temp_k;
    out.plasma_index = std::clamp(plasma_idx, 0.0, 1.0);
    out.plasma_frequency_ghz = fp_ghz;
    out.plasma_blackout = blackout ? 1 : 0;
    out.g_load_axial = g_load;
    out.soot_index = next_soot;
    out.prandtl_glauert_index = std::min(1.0, pg_index);
}

inline void compute_aero_and_plasma(
    const AeroConfigC& cfg,
    const AeroInputC& inp,
    AeroOutputC& out
) noexcept {
    const Phase1Tables tables = Phase1Tables::from_config(cfg);
    compute_aero_and_plasma_tables(cfg, tables, inp, out);
}

}  // namespace booster
