#include "booster_physics.hpp"

#include <algorithm>
#include <cmath>
#include <condition_variable>
#include <cstdint>
#include <functional>
#include <mutex>
#include <thread>
#include <vector>

namespace booster {
namespace {

/**
 * Persistent lightweight C++20 worker pool for zero-allocation parallel batch physics stepping.
 * Avoids OpenMP runtime library dependencies while scaling linearly across Apple Silicon P+E cores
 * and Linux multi-core containers.
 */
class PersistentThreadPool {
public:
    explicit PersistentThreadPool(std::size_t worker_count)
        : stop_(false), active_jobs_(0), generation_(0) {
        const std::size_t n = std::max<std::size_t>(1, worker_count);
        workers_.reserve(n);
        for (std::size_t i = 0; i < n; ++i) {
            workers_.emplace_back([this, i]() { worker_loop(i); });
        }
    }

    ~PersistentThreadPool() {
        {
            std::lock_guard<std::mutex> lock(mtx_);
            stop_ = true;
            ++generation_;
        }
        cv_start_.notify_all();
        for (auto& w : workers_) {
            if (w.joinable()) {
                w.join();
            }
        }
    }

    std::size_t size() const noexcept { return workers_.size(); }

    void parallel_for(std::size_t count, const std::function<void(std::size_t, std::size_t)>& fn) {
        if (count == 0) {
            return;
        }
        const std::size_t n_threads = std::min(workers_.size(), count);
        if (n_threads <= 1 || count < 16) {
            fn(0, count);
            return;
        }

        {
            std::lock_guard<std::mutex> lock(mtx_);
            current_fn_ = &fn;
            total_items_ = count;
            active_workers_ = n_threads;
            active_jobs_ = n_threads;
            ++generation_;
        }
        cv_start_.notify_all();

        std::unique_lock<std::mutex> lock(mtx_);
        cv_done_.wait(lock, [this]() { return active_jobs_ == 0; });
        current_fn_ = nullptr;
    }

private:
    void worker_loop(std::size_t tid) {
        std::uint64_t seen_gen = 0;
        for (;;) {
            const std::function<void(std::size_t, std::size_t)>* fn = nullptr;
            std::size_t begin = 0;
            std::size_t end = 0;
            {
                std::unique_lock<std::mutex> lock(mtx_);
                cv_start_.wait(lock, [this, seen_gen]() { return stop_ || generation_ != seen_gen; });
                if (stop_) {
                    return;
                }
                seen_gen = generation_;
                if (tid >= active_workers_) {
                    continue;
                }
                fn = current_fn_;
                const std::size_t chunk = (total_items_ + active_workers_ - 1) / active_workers_;
                begin = std::min(total_items_, tid * chunk);
                end = std::min(total_items_, begin + chunk);
            }

            if (fn != nullptr && begin < end) {
                (*fn)(begin, end);
            }

            {
                std::lock_guard<std::mutex> lock(mtx_);
                if (--active_jobs_ == 0) {
                    cv_done_.notify_one();
                }
            }
        }
    }

    std::vector<std::thread> workers_;
    std::mutex mtx_;
    std::condition_variable cv_start_;
    std::condition_variable cv_done_;
    bool stop_;
    std::size_t active_jobs_;
    std::size_t active_workers_ = 0;
    std::size_t total_items_ = 0;
    std::uint64_t generation_;
    const std::function<void(std::size_t, std::size_t)>* current_fn_ = nullptr;
};

PersistentThreadPool& global_pool() {
    static PersistentThreadPool pool(
        std::max<std::size_t>(1, std::min<std::size_t>(16, std::thread::hardware_concurrency()))
    );
    return pool;
}

/** Fast deterministic SplitMix64 hash -> N(0, 1) Gaussian noise (thread-safe, zero shared state). */
inline double fast_normal(std::uint64_t seed) noexcept {
    auto next_u01 = [](std::uint64_t& x) -> double {
        x += 0x9e3779b97f4a7c15ULL;
        std::uint64_t z = x;
        z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9ULL;
        z = (z ^ (z >> 27)) * 0x94d049bb133111ebULL;
        z = z ^ (z >> 31);
        return std::max(1e-12, static_cast<double>(z >> 11) * (1.0 / 9007199254740992.0));
    };
    const double u1 = next_u01(seed);
    const double u2 = next_u01(seed);
    return std::sqrt(-2.0 * std::log(u1)) * std::cos(2.0 * kPi * u2);
}

inline void quat_to_rotmat(double qw, double qx, double qy, double qz, double r[9]) noexcept {
    const double xx = qx * qx;
    const double yy = qy * qy;
    const double zz = qz * qz;
    const double xy = qx * qy;
    const double xz = qx * qz;
    const double yz = qy * qz;
    const double wx = qw * qx;
    const double wy = qw * qy;
    const double wz = qw * qz;
    r[0] = 1.0 - 2.0 * (yy + zz);
    r[1] = 2.0 * (xy - wz);
    r[2] = 2.0 * (xz + wy);
    r[3] = 2.0 * (xy + wz);
    r[4] = 1.0 - 2.0 * (xx + zz);
    r[5] = 2.0 * (yz - wx);
    r[6] = 2.0 * (xz - wy);
    r[7] = 2.0 * (yz + wx);
    r[8] = 1.0 - 2.0 * (xx + yy);
}

/** Step a single vectorized 6-DoF booster environment by `substeps * dt` with full Phase 1 physics. */
inline void step_single_batch_env(
    std::size_t env_idx,
    const AeroConfigC& cfg,
    const Phase1Tables& tables,
    double dry_mass_kg,
    double max_thrust_n,
    double isp_s,
    double com_height_m,
    double wind_east_mps,
    double wind_north_mps,
    double wind_shear_scale,
    double turb_intensity,
    double dt,
    int substeps,
    double* st,
    const double* act,
    double* obs
) noexcept {
    double px = st[0];
    double py = st[1];
    double pz = st[2];
    double vx = st[3];
    double vy = st[4];
    double vz = st[5];
    double qw = st[6];
    double qx = st[7];
    double qy = st[8];
    double qz = st[9];
    double wx = st[10];
    double wy = st[11];
    double wz = st[12];
    double prop_kg = std::max(0.0, st[13]);
    double tps_temp_k = st[14];
    double soot_idx = st[15];
    double u_turb = st[16];
    double v_turb = st[17];
    double w_turb = st[18];
    double sim_t = st[19];

    const double cmd_throttle = std::clamp(act[0], 0.0, 1.0);
    const double tvc_pitch = std::clamp(act[1], -0.26, 0.26);
    const double tvc_yaw = std::clamp(act[2], -0.26, 0.26);
    const double fin_roll = std::clamp(act[3], -0.35, 0.35);
    const double fin_pitch = std::clamp(act[4], -0.35, 0.35);
    const double fin_yaw = std::clamp(act[5], -0.35, 0.35);

    const double cluster_scale =
        cfg.max_thrust_sl_n > 1.0 ? (max_thrust_n / cfg.max_thrust_sl_n) : 1.0;

    AeroInputC aero_in{};
    AeroOutputC aero_out{};
    Us76SampleC atm{};
    double done_flag = 0.0;
    double agl_m = std::max(0.0, pz - com_height_m);

    for (int s = 0; s < substeps; ++s) {
        if (done_flag > 0.5) {
            break;
        }

        const double total_mass = std::max(1000.0, dry_mass_kg + prop_kg);
        const double fill_frac = cfg.max_reentry_propellant_kg > 1.0
            ? std::clamp(prop_kg / cfg.max_reentry_propellant_kg, 0.0, 1.0)
            : 0.0;
        const double com_z_now = cfg.com_z_dry_from_base_m +
            fill_frac * (cfg.com_z_wet_from_base_m - cfg.com_z_dry_from_base_m);

        // 1. Altitude-layered wind shear + Dryden turbulence (zero-alloc C++)
        const double alt = std::max(0.0, pz);
        double wind_e = 0.0;
        double wind_n = 0.0;
        double wind_z = 0.0;
        if (alt <= 42000.0) {
            const double bnd = 0.72 + 0.55 * std::min(1.0, std::pow(alt / 1200.0, 0.38));
            const double taper = alt <= 16000.0 ? 1.0 : std::exp(-(alt - 16000.0) / 6500.0);
            const double dj = (alt - 10500.0) / 3100.0;
            const double jet = std::exp(-0.5 * dj * dj);
            const double shear_e = wind_shear_scale * 22.0 * jet;
            const double shear_n = wind_shear_scale * 6.5 * std::sin(alt / 4200.0) * jet;
            const double turb = turb_intensity * taper;
            if (turb > 1e-4) {
                const double spd_ref = std::clamp(std::sqrt(vx * vx + vy * vy + vz * vz), 12.0, 350.0);
                const double zc = std::clamp(alt, 15.0, 6000.0);
                const double lu = std::clamp(zc / std::pow(0.177 + 0.000823 * zc, 1.2), 45.0, 533.0);
                const double lw = std::clamp(zc, 20.0, 533.0);
                const double au = std::min(1.0, dt / std::max(0.25, lu / spd_ref));
                const double aw = std::min(1.0, dt / std::max(0.18, lw / spd_ref));
                const double sig_h = turb * (3.2 + 4.5 * jet);
                const double sig_w = sig_h * 0.55;
                const std::uint64_t step_hash =
                    (static_cast<std::uint64_t>(env_idx) << 32) ^
                    static_cast<std::uint64_t>(sim_t * 1000.0 + s * 17);
                u_turb += au * (-u_turb) + sig_h * std::sqrt(2.0 * au) * fast_normal(step_hash + 1);
                v_turb += au * (-v_turb) + sig_h * std::sqrt(2.0 * au) * fast_normal(step_hash + 2);
                w_turb += aw * (-w_turb) + sig_w * std::sqrt(2.0 * aw) * fast_normal(step_hash + 3);
            }
            wind_e = (wind_east_mps * bnd + shear_e) * taper + u_turb;
            wind_n = (wind_north_mps * bnd + shear_n) * taper + v_turb;
            wind_z = w_turb;
        }

        // 2. Pressure-dependent Merlin propulsion + US-76 ambient sample
        atm = tables.sample_us76(cfg, alt);
        const double p_ratio = std::clamp(
            atm.pressure_pa / std::max(1.0, cfg.sea_level_pressure_pa), 0.0, 1.0
        );
        const double single_max_t = cfg.max_thrust_vac_n -
            p_ratio * (cfg.max_thrust_vac_n - cfg.max_thrust_sl_n);
        const double max_t_now = single_max_t * cluster_scale;
        const double isp_now = cfg.isp_vac_s > 0.0
            ? (cfg.isp_vac_s - p_ratio * (cfg.isp_vac_s - cfg.isp_sl_s))
            : isp_s;
        const double eff_throttle = prop_kg > 1.0 ? cmd_throttle : 0.0;
        const double thrust_n = eff_throttle * max_t_now;

        // 3. Full Phase 1 Compressible Mach 0-7 Aerodynamics, CP shift, Grid Fins & Plasma
        quat_to_rotmat(qw, qx, qy, qz, aero_in.rot_mat);
        aero_in.alt_m = alt;
        aero_in.agl_m = agl_m;
        aero_in.vel_x = vx;
        aero_in.vel_y = vy;
        aero_in.vel_z = vz;
        aero_in.ang_vel_b_x = wx;
        aero_in.ang_vel_b_y = wy;
        aero_in.ang_vel_b_z = wz;
        aero_in.wind_x = wind_e;
        aero_in.wind_y = wind_n;
        aero_in.wind_z = wind_z;
        aero_in.grid_fins_rad[0] = fin_roll + fin_yaw;
        aero_in.grid_fins_rad[1] = fin_pitch + fin_yaw;
        aero_in.grid_fins_rad[2] = -fin_roll + fin_yaw;
        aero_in.grid_fins_rad[3] = -fin_pitch + fin_yaw;
        aero_in.fins_progress = 1.0;
        aero_in.com_z_from_base_m = com_z_now;
        aero_in.throttle = eff_throttle;
        aero_in.filtered_thrust_n = thrust_n;
        aero_in.total_mass_kg = total_mass;
        aero_in.tps_temp_k = tps_temp_k;
        aero_in.soot_index = soot_idx;
        aero_in.dt = dt;
        compute_aero_and_plasma_tables(cfg, tables, aero_in, aero_out);

        tps_temp_k = aero_out.tps_temp_k;
        soot_idx = aero_out.soot_index;

        // 4. Thrust vectoring (TVC) body force & torque using dynamic CoM lever arm
        const double fbx = thrust_n * std::sin(tvc_pitch);
        const double fby = thrust_n * std::sin(tvc_yaw);
        const double fbz = thrust_n * std::cos(tvc_pitch) * std::cos(tvc_yaw);
        const double r_nozzle_z = -com_z_now;

        const double fwx = aero_in.rot_mat[0] * fbx + aero_in.rot_mat[1] * fby + aero_in.rot_mat[2] * fbz;
        const double fwy = aero_in.rot_mat[3] * fbx + aero_in.rot_mat[4] * fby + aero_in.rot_mat[5] * fbz;
        const double fwz = aero_in.rot_mat[6] * fbx + aero_in.rot_mat[7] * fby + aero_in.rot_mat[8] * fbz;

        const double ax = (fwx + aero_out.drag_w[0]) / total_mass;
        const double ay = (fwy + aero_out.drag_w[1]) / total_mass;
        const double az = (fwz + aero_out.drag_w[2]) / total_mass - atm.gravity_mps2;

        // Symplectic Euler translational integration
        vx += ax * dt;
        vy += ay * dt;
        vz += az * dt;
        px += vx * dt;
        py += vy * dt;
        pz += vz * dt;

        // 5. Rotational 6-DoF rigid-body integration using exact dry-to-wet dynamic inertia tensor
        const double i_trans = std::max(
            1e5,
            cfg.dry_inertia_ixx_iyy_kgm2 +
                fill_frac * (cfg.wet_inertia_ixx_iyy_kgm2 - cfg.dry_inertia_ixx_iyy_kgm2)
        );
        const double i_roll = std::max(
            2e4,
            cfg.dry_inertia_izz_kgm2 +
                fill_frac * (cfg.wet_inertia_izz_kgm2 - cfg.dry_inertia_izz_kgm2)
        );

        const double tau_x = -r_nozzle_z * fby + aero_out.fin_torque_b[0];
        const double tau_y = r_nozzle_z * fbx + aero_out.fin_torque_b[1];
        const double tau_z = aero_out.fin_torque_b[2];

        wx += (tau_x / i_trans) * dt;
        wy += (tau_y / i_trans) * dt;
        wz += (tau_z / i_roll) * dt;

        // Quaternion exponential-map first-order step + normalization
        const double half_dt = 0.5 * dt;
        const double dqw = -half_dt * (qx * wx + qy * wy + qz * wz);
        const double dqx = half_dt * (qw * wx + qy * wz - qz * wy);
        const double dqy = half_dt * (qw * wy - qx * wz + qz * wx);
        const double dqz = half_dt * (qw * wz + qx * wy - qy * wx);
        qw += dqw;
        qx += dqx;
        qy += dqy;
        qz += dqz;
        const double q_norm = std::sqrt(qw * qw + qx * qx + qy * qy + qz * qz);
        if (q_norm > 1e-9) {
            const double inv_q = 1.0 / q_norm;
            qw *= inv_q;
            qx *= inv_q;
            qy *= inv_q;
            qz *= inv_q;
        }

        // 6. Rocket equation mass depletion using ambient-pressure Isp(P_a)
        if (thrust_n > 0.0 && isp_now > 1.0) {
            const double mdot = thrust_n / (isp_now * cfg.standard_gravity_mps2);
            prop_kg = std::max(0.0, prop_kg - mdot * dt);
        }

        sim_t += dt;
        agl_m = pz - com_height_m;
        if (agl_m <= kBasePadDeckZM && vz <= 0.0) {
            const double bz_z = std::clamp(1.0 - 2.0 * (qx * qx + qy * qy), -1.0, 1.0);
            const double tilt_deg = std::acos(bz_z) * kRadToDeg;
            const double h_spd = std::hypot(vx, vy);
            const bool soft = (-vz <= 2.4 && h_spd <= 1.2 && tilt_deg <= 10.0);
            done_flag = soft ? 1.0 : 2.0;
            pz = com_height_m + kBasePadDeckZM;
            agl_m = kBasePadDeckZM;
            vx = 0.0;
            vy = 0.0;
            vz = 0.0;
            wx = 0.0;
            wy = 0.0;
            wz = 0.0;
            break;
        }
    }

    st[0] = px;
    st[1] = py;
    st[2] = pz;
    st[3] = vx;
    st[4] = vy;
    st[5] = vz;
    st[6] = qw;
    st[7] = qx;
    st[8] = qy;
    st[9] = qz;
    st[10] = wx;
    st[11] = wy;
    st[12] = wz;
    st[13] = prop_kg;
    st[14] = tps_temp_k;
    st[15] = soot_idx;
    st[16] = u_turb;
    st[17] = v_turb;
    st[18] = w_turb;
    st[19] = sim_t;

    const double bz_z = std::clamp(1.0 - 2.0 * (qx * qx + qy * qy), -1.0, 1.0);
    obs[0] = aero_out.mach;
    obs[1] = aero_out.dynamic_pressure_kpa;
    obs[2] = aero_out.heat_flux_kwpm2;
    obs[3] = aero_out.plasma_index;
    obs[4] = aero_out.g_load_axial;
    obs[5] = std::acos(bz_z) * kRadToDeg;
    obs[6] = std::max(0.0, agl_m);
    obs[7] = done_flag;
}

}  // namespace
}  // namespace booster

extern "C" {

int32_t booster_cpp_abi_version() {
    return 2;
}

int32_t booster_cpp_worker_threads() {
    return static_cast<int32_t>(booster::global_pool().size());
}

void booster_eval_us76(
    const booster::AeroConfigC* cfg,
    double geometric_altitude_m,
    booster::Us76SampleC* out
) {
    if (cfg != nullptr && out != nullptr) {
        const booster::Phase1Tables tables = booster::Phase1Tables::from_config(*cfg);
        *out = tables.sample_us76(*cfg, geometric_altitude_m);
    }
}

void booster_eval_ocean_deck(
    double sim_time_s,
    double sea_state,
    int32_t is_asds,
    booster::OceanDeckC* out
) {
    if (out != nullptr) {
        *out = booster::evaluate_ocean_deck(sim_time_s, sea_state, is_asds != 0);
    }
}

void booster_step_slosh(
    booster::SloshStateC* state,
    double lat_accel_b_x,
    double lat_accel_b_y,
    double propellant_kg,
    double max_propellant_kg,
    double dt,
    double* out_torque_b_3
) {
    if (state != nullptr && out_torque_b_3 != nullptr) {
        booster::step_slosh(
            *state,
            lat_accel_b_x,
            lat_accel_b_y,
            propellant_kg,
            max_propellant_kg,
            dt,
            out_torque_b_3
        );
    }
}

void booster_compute_aero_plasma(
    const booster::AeroConfigC* cfg,
    const booster::AeroInputC* inp,
    booster::AeroOutputC* out
) {
    if (cfg != nullptr && inp != nullptr && out != nullptr) {
        booster::compute_aero_and_plasma(*cfg, *inp, *out);
    }
}

void booster_batch_step_6dof(
    int32_t num_envs,
    const booster::AeroConfigC* cfg,
    double dry_mass_kg,
    double max_thrust_n,
    double isp_s,
    double com_height_m,
    double wind_east_mps,
    double wind_north_mps,
    double wind_shear_scale,
    double turb_intensity,
    double dt,
    int32_t substeps,
    double* states_flat,
    const double* actions_flat,
    double* obs_flat
) {
    if (num_envs <= 0 || cfg == nullptr || states_flat == nullptr || actions_flat == nullptr || obs_flat == nullptr) {
        return;
    }
    const int safe_substeps = std::max(1, substeps);
    const booster::AeroConfigC cfg_copy = *cfg;
    const booster::Phase1Tables tables = booster::Phase1Tables::from_config(cfg_copy);

    booster::global_pool().parallel_for(
        static_cast<std::size_t>(num_envs),
        [&, cfg_copy, tables](std::size_t begin, std::size_t end) {
            for (std::size_t i = begin; i < end; ++i) {
                booster::step_single_batch_env(
                    i,
                    cfg_copy,
                    tables,
                    dry_mass_kg,
                    max_thrust_n,
                    isp_s,
                    com_height_m,
                    wind_east_mps,
                    wind_north_mps,
                    wind_shear_scale,
                    turb_intensity,
                    dt,
                    safe_substeps,
                    states_flat + i * booster::kBatchStateStride,
                    actions_flat + i * booster::kBatchActionStride,
                    obs_flat + i * booster::kBatchObsStride
                );
            }
        }
    );
}

}  // extern "C"
