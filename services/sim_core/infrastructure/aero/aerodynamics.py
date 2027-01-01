"""C1-smooth compressible Mach 0-7 booster aerodynamics, normal force, CP shift & 4 grid fins."""

from __future__ import annotations

import math
from dataclasses import dataclass

from sim_core.config.models import AeroCoefficientsConfig, BoosterConfig

_RAD_TO_DEG: float = 180.0 / math.pi


class PchipCurve1D:
    """Monotone piecewise cubic Hermite interpolating polynomial (Fritsch-Carlson C1-smooth).

    Provides exact knot interpolation, continuous value and first derivative across all knots,
    zero overshoot around the transonic wave-drag peak, and O(1) scalar evaluation at 200 Hz.
    """

    def __init__(self, x_knots: tuple[float, ...], y_knots: tuple[float, ...]) -> None:
        """Build Fritsch-Carlson Hermite slopes for strictly increasing ``x_knots``."""
        if len(x_knots) != len(y_knots) or len(x_knots) < 2:
            raise ValueError("PchipCurve1D requires >= 2 matching (x, y) knots.")
        for i in range(1, len(x_knots)):
            if x_knots[i] <= x_knots[i - 1]:
                raise ValueError("PchipCurve1D x_knots must be strictly increasing.")

        self._x = x_knots
        self._y = y_knots
        n = len(x_knots)
        h = [x_knots[i + 1] - x_knots[i] for i in range(n - 1)]
        delta = [(y_knots[i + 1] - y_knots[i]) / h[i] for i in range(n - 1)]

        d = [0.0] * n
        if n == 2:
            d[0] = delta[0]
            d[1] = delta[0]
        else:
            # Interior slopes via weighted harmonic mean when adjacent secants share sign
            for k in range(1, n - 1):
                if delta[k - 1] * delta[k] > 0.0:
                    w1 = 2.0 * h[k] + h[k - 1]
                    w2 = h[k] + 2.0 * h[k - 1]
                    d[k] = (w1 + w2) / (w1 / delta[k - 1] + w2 / delta[k])
                else:
                    d[k] = 0.0

            # Endpoint slopes (shape-preserving three-point formula)
            d[0] = self._endpoint_slope(h[0], h[1], delta[0], delta[1])
            d[n - 1] = self._endpoint_slope(h[n - 2], h[n - 3], delta[n - 2], delta[n - 3])

        self._h = tuple(h)
        self._d = tuple(d)

    @staticmethod
    def _endpoint_slope(h0: float, h1: float, del0: float, del1: float) -> float:
        """Compute non-oscillatory one-sided Fritsch-Carlson endpoint derivative."""
        slope = ((2.0 * h0 + h1) * del0 - h0 * del1) / (h0 + h1)
        if slope * del0 <= 0.0:
            return 0.0
        if del0 * del1 <= 0.0 and abs(slope) > abs(3.0 * del0):
            return 3.0 * del0
        return slope

    def evaluate(self, x: float) -> float:
        """Evaluate the C1-smooth curve at ``x`` (clamped smoothly to endpoint values)."""
        xs = self._x
        ys = self._y
        if x <= xs[0]:
            return ys[0]
        if x >= xs[-1]:
            return ys[-1]

        # Small knot tables (<= 10 knots): linear scan is faster than bisect overhead
        idx = 0
        last_seg = len(xs) - 2
        while idx < last_seg and x > xs[idx + 1]:
            idx += 1

        hk = self._h[idx]
        t = (x - xs[idx]) / hk
        t2 = t * t
        t3 = t2 * t
        h00 = 2.0 * t3 - 3.0 * t2 + 1.0
        h10 = t3 - 2.0 * t2 + t
        h01 = -2.0 * t3 + 3.0 * t2
        h11 = t3 - t2
        return (
            h00 * ys[idx]
            + h10 * hk * self._d[idx]
            + h01 * ys[idx + 1]
            + h11 * hk * self._d[idx + 1]
        )


@dataclass(frozen=True, slots=True)
class AeroEvaluation:
    """Complete 6-DoF compressible aerodynamic wrench and diagnostic coefficients."""

    mach: float
    dynamic_pressure_pa: float
    aoa_retro_deg: float
    axial_cd: float
    normal_cn: float
    cp_z_from_base_m: float
    force_body_n: tuple[float, float, float]
    torque_body_nm: tuple[float, float, float]
    grid_fin_torque_body_nm: tuple[float, float, float]
    total_aero_force_mag_n: float


class CompressibleBoosterAeroModel:
    """Full Mach 0-7 compressible aerodynamics for a Falcon-9-class first-stage booster.

    Models:
      - C1-smooth PCHIP axial force coefficient ``C_A(M, alpha)`` with transonic wave-drag peak
        around Mach 1.05.
      - Slender-body + crossflow normal force ``C_N(alpha, M)`` for lifting-body glide authority.
      - Mach-dependent Center-of-Pressure shift ``z_CP(M)`` generating real restoring/pitching
        moments from ``(z_CP(M) - z_CoM(t)) x F_aero``.
      - Aerodynamic pitch/yaw/roll damping derivatives.
      - 4 individually actuated cast-titanium Grid Fins scaled by ``q * C_{L,delta}(M)`` and
        deployment progress.
    """

    def __init__(
        self,
        aero_config: AeroCoefficientsConfig,
        booster_config: BoosterConfig,
    ) -> None:
        """Build Mach 0-7 PCHIP tables anchored to YAML aerodynamic & booster parameters."""
        self._aero = aero_config
        self._geom = booster_config.geometry
        self._surf = booster_config.surfaces

        # Axial drag curve C_A0(M) at zero retrograde AoA (Mach 0 -> 7)
        cd_sub = aero_config.subsonic_axial_cd
        cd_trans = aero_config.transonic_peak_axial_cd
        cd_sup = aero_config.supersonic_axial_cd
        self._ca_curve = PchipCurve1D(
            x_knots=(0.0, 0.55, 0.85, 1.05, 1.35, 2.0, 3.5, 5.0, 7.0),
            y_knots=(
                cd_sub,
                cd_sub * 1.03,
                cd_sub + 0.35 * (cd_trans - cd_sub),
                cd_trans,
                cd_sup + 0.32 * (cd_trans - cd_sup),
                cd_sup * 1.04,
                cd_sup,
                cd_sup * 0.96,
                cd_sup * 0.93,
            ),
        )

        # Normal-force slope C_{N,alpha}(M) [1/rad] anchored to YAML baseline
        cn_sub = aero_config.normal_force_cn_alpha_per_rad
        self._cn_alpha_curve = PchipCurve1D(
            x_knots=(0.0, 0.60, 0.90, 1.08, 1.40, 2.2, 4.0, 7.0),
            y_knots=(
                cn_sub,
                cn_sub * 1.06,
                cn_sub * 1.22,
                cn_sub * 1.30,
                cn_sub * 1.12,
                cn_sub * 0.94,
                cn_sub * 0.84,
                cn_sub * 0.78,
            ),
        )

        # Mach-dependent Center of Pressure z_CP(M) [m from octaweb base]
        # Stays above CoM (17.8-19.6 m) for tail-first aerodynamic stability, shifting
        # noticeably aft/forward through the transonic shock regime (Mach 0.85-1.35).
        height_m = booster_config.geometry.total_height_m
        self._z_cp_curve = PchipCurve1D(
            x_knots=(0.0, 0.60, 0.90, 1.05, 1.35, 2.2, 4.0, 7.0),
            y_knots=(
                0.555 * height_m,  # ~22.87 m subsonic
                0.548 * height_m,  # ~22.58 m high subsonic
                0.515 * height_m,  # ~21.22 m transonic shift toward base
                0.495 * height_m,  # ~20.39 m transonic minimum margin
                0.522 * height_m,  # ~21.51 m low supersonic recovery
                0.548 * height_m,  # ~22.58 m supersonic
                0.562 * height_m,  # ~23.15 m high supersonic
                0.570 * height_m,  # ~23.48 m hypersonic Newtonian limit
            ),
        )

        # Grid-fin lift effectiveness C_{L,delta}(M) [1/rad] (drops smoothly at hypersonic Mach)
        self._fin_cl_curve = PchipCurve1D(
            x_knots=(0.0, 0.65, 0.95, 1.10, 1.45, 2.5, 4.5, 7.0),
            y_knots=(2.35, 2.50, 2.95, 3.10, 2.35, 1.85, 1.55, 1.30),
        )

        # Precompute static geometry dimensions for zero-allocation 200 Hz evaluation
        self._s_ref = aero_config.reference_area_m2
        self._length_m = booster_config.geometry.total_height_m
        self._fin_area_m2 = self._surf.grid_fin_span_m * self._surf.grid_fin_chord_m
        self._fin_z_from_base_m = (
            self._geom.com_z_wet_from_base_m + self._surf.grid_fin_z_from_com_m
        )
        self._fin_roll_lever_m = self._geom.fuselage_radius_m + 0.5 * self._surf.grid_fin_span_m

    def axial_cd(self, mach: float, aoa_rad: float = 0.0) -> float:
        """Evaluate C1-smooth axial force coefficient ``C_A(M, alpha)``."""
        m = max(0.0, mach)
        ca0 = self._ca_curve.evaluate(m)
        # Mild axial drag modulation with angle of attack (blunt base projected exposure)
        return ca0 * (0.72 + 0.28 * abs(math.cos(aoa_rad)))

    def normal_cn(self, mach: float, aoa_rad: float) -> float:
        """Evaluate C1-smooth fuselage normal-force coefficient ``C_N(alpha, M)``."""
        m = max(0.0, mach)
        cn_alpha = self._cn_alpha_curve.evaluate(m)
        sin_a = math.sin(aoa_rad)
        cos_a = math.cos(aoa_rad)
        # Jorgensen slender-body potential + viscous crossflow normal force
        linear_term = cn_alpha * sin_a * abs(cos_a)
        crossflow_term = 1.15 * sin_a * abs(sin_a)
        return linear_term + crossflow_term

    def cp_z_from_base_m(self, mach: float, grid_fins_progress: float = 1.0) -> float:
        """Evaluate Mach-dependent Center of Pressure ``z_CP(M)`` [m from octaweb base]."""
        base_cp = self._z_cp_curve.evaluate(max(0.0, mach))
        # Deploying the 4 upper grid fins shifts the effective CP slightly upward toward interstage
        fin_shift_m = 1.15 * max(0.0, min(1.0, grid_fins_progress))
        return base_cp + fin_shift_m

    def fin_cl_delta(self, mach: float) -> float:
        """Evaluate grid-fin lift-slope effectiveness ``C_{L,delta}(M)``."""
        return self._fin_cl_curve.evaluate(max(0.0, mach))

    def evaluate(
        self,
        vel_air_body_mps: tuple[float, float, float],
        ang_vel_body_radps: tuple[float, float, float],
        air_density_kgpm3: float,
        speed_of_sound_mps: float,
        com_z_from_base_m: float,
        grid_fins_rad: tuple[float, float, float, float],
        grid_fins_progress: float,
        include_cp_moment: bool = True,
    ) -> AeroEvaluation:
        """Compute full 6-DoF compressible aerodynamic forces and torques in body frame.

        With ``include_cp_moment=False`` (testbench ``fins_only`` profile) the fuselage
        ``(z_CP - z_CoM) x F_N`` pitching moment is omitted; aerodynamic damping and grid-fin
        torques are always kept.
        """
        vx_b, vy_b, vz_b = vel_air_body_mps
        wx_b, wy_b, wz_b = ang_vel_body_radps
        speed = math.sqrt(vx_b * vx_b + vy_b * vy_b + vz_b * vz_b)
        mach = speed / speed_of_sound_mps if speed_of_sound_mps > 1.0 else 0.0
        q_pa = 0.5 * air_density_kgpm3 * speed * speed
        cp_z = self.cp_z_from_base_m(mach, grid_fins_progress)

        if speed <= 1e-4 or q_pa <= 1e-6:
            return AeroEvaluation(
                mach=mach,
                dynamic_pressure_pa=q_pa,
                aoa_retro_deg=0.0,
                axial_cd=self.axial_cd(mach, 0.0),
                normal_cn=0.0,
                cp_z_from_base_m=cp_z,
                force_body_n=(0.0, 0.0, 0.0),
                torque_body_nm=(0.0, 0.0, 0.0),
                grid_fin_torque_body_nm=(0.0, 0.0, 0.0),
                total_aero_force_mag_n=0.0,
            )

        # Retrograde angle of attack: angle between incoming air (-v_air) and tail axis (-Z_B),
        # i.e. angle between v_air and -Z_B -> cos(aoa_retro) = -vz_b / speed
        cos_retro = max(-1.0, min(1.0, -vz_b / speed))
        aoa_retro_rad = math.acos(cos_retro)
        aoa_retro_deg = aoa_retro_rad * _RAD_TO_DEG

        # Total angle of attack relative to longitudinal axis for symmetric axial/normal projection
        v_lat = math.hypot(vx_b, vy_b)
        alpha_total_rad = math.atan2(v_lat, abs(vz_b))

        ca = self.axial_cd(mach, alpha_total_rad)
        cn = self.normal_cn(mach, alpha_total_rad)
        q_s = q_pa * self._s_ref

        # Axial force opposes vz_b along body Z
        fz_body = -math.copysign(q_s * ca, vz_b) if abs(vz_b) > 1e-4 else 0.0

        # Normal force opposes lateral crossflow (vx_b, vy_b) in the body XY plane
        if v_lat > 1e-5:
            fn_mag = q_s * cn
            fx_body = -fn_mag * (vx_b / v_lat)
            fy_body = -fn_mag * (vy_b / v_lat)
        else:
            fx_body = 0.0
            fy_body = 0.0

        # Body aerodynamic moment from shifting Center of Pressure: r_cp x F_body
        # r_cp = (0, 0, z_CP(M) - z_CoM(t)) -> tau = (-dz * Fy, +dz * Fx, 0)
        dz_cp = cp_z - com_z_from_base_m
        tau_cp_x = -dz_cp * fy_body if include_cp_moment else 0.0
        tau_cp_y = dz_cp * fx_body if include_cp_moment else 0.0

        # Aerodynamic pitch/yaw/roll damping derivatives proportional to q * S * L^2 / (2V)
        aero_damp_coeff = (q_s * self._length_m * self._length_m) / (2.0 * max(15.0, speed))
        cmq_pitch_yaw = 0.085
        clp_roll = 0.012
        tau_damp_x = -cmq_pitch_yaw * aero_damp_coeff * wx_b
        tau_damp_y = -cmq_pitch_yaw * aero_damp_coeff * wy_b
        tau_damp_z = -clp_roll * aero_damp_coeff * wz_b

        # Individual 4-Grid-Fin control forces & moments scaled by q * C_{L,delta}(M)
        fin_fx = 0.0
        fin_fy = 0.0
        tau_fin_x = 0.0
        tau_fin_y = 0.0
        tau_fin_z = 0.0
        fin_prog = max(0.0, min(1.0, grid_fins_progress))
        if fin_prog > 0.05 and q_pa > 1.0:
            cl_delta = self.fin_cl_delta(mach)
            q_fin = min(q_pa, 120_000.0) * self._fin_area_m2 * cl_delta * fin_prog
            lever_z = self._fin_z_from_base_m - com_z_from_base_m

            # Fins 0 (+X) and 2 (-X) steer roll/Y-force; Fins 1 (+Y) and 3 (-Y) steer pitch/X-force
            diff_roll_fin = 0.5 * (grid_fins_rad[0] - grid_fins_rad[2])
            diff_pitch_fin = 0.5 * (grid_fins_rad[1] - grid_fins_rad[3])
            common_yaw_fin = 0.25 * (
                grid_fins_rad[0] + grid_fins_rad[1] + grid_fins_rad[2] + grid_fins_rad[3]
            )

            fin_fx = q_fin * 2.0 * diff_pitch_fin
            fin_fy = -q_fin * 2.0 * diff_roll_fin
            tau_fin_x = max(-650_000.0, min(650_000.0, q_fin * lever_z * diff_roll_fin))
            tau_fin_y = max(-650_000.0, min(650_000.0, q_fin * lever_z * diff_pitch_fin))
            tau_fin_z = max(
                -220_000.0, min(220_000.0, q_fin * self._fin_roll_lever_m * 4.0 * common_yaw_fin)
            )

        total_fx = fx_body + fin_fx
        total_fy = fy_body + fin_fy
        total_fz = fz_body

        total_tx = tau_cp_x + tau_damp_x + tau_fin_x
        total_ty = tau_cp_y + tau_damp_y + tau_fin_y
        total_tz = tau_damp_z + tau_fin_z

        total_f_mag = math.sqrt(total_fx * total_fx + total_fy * total_fy + total_fz * total_fz)

        return AeroEvaluation(
            mach=mach,
            dynamic_pressure_pa=q_pa,
            aoa_retro_deg=aoa_retro_deg,
            axial_cd=ca,
            normal_cn=cn,
            cp_z_from_base_m=cp_z,
            force_body_n=(total_fx, total_fy, total_fz),
            torque_body_nm=(total_tx, total_ty, total_tz),
            grid_fin_torque_body_nm=(tau_fin_x, tau_fin_y, tau_fin_z),
            total_aero_force_mag_n=total_f_mag,
        )
