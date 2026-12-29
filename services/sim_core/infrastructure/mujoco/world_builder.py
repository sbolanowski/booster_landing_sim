"""Procedural MuJoCo MJCF XML world builder for the Falcon 9 Block 5 class booster and LZ-1 pad."""

from __future__ import annotations

import math
from pathlib import Path
from typing import Final

from sim_core.config.models import AppConfig

_DEGREES_TO_RADIANS: Final[float] = math.pi / 180.0
_MIN_OFFSCREEN_BUFFER_PX: Final[int] = 800
_AZIMUTH_ANGLES_RAD: Final[tuple[float, ...]] = (
    0.0,
    0.5 * math.pi,
    math.pi,
    1.5 * math.pi,
)


def _grid_fin_body_xml(
    idx: int,
    azimuth_rad: float,
    fuselage_radius_m: float,
    fin_z_m: float,
    span_m: float,
    chord_m: float,
) -> str:
    """Build one articulated open-lattice cast-titanium Grid Fin near the interstage."""
    mount_r = fuselage_radius_m + 0.14
    mx = mount_r * math.cos(azimuth_rad)
    my = mount_r * math.sin(azimuth_rad)
    half_span = span_m * 0.5
    half_chord = chord_m * 0.5
    x0 = 0.06
    x1 = x0 + span_m
    xc = 0.5 * (x0 + x1)
    bar_t = 0.032
    depth_half = 0.095

    # Open perimeter frame + diagonal cast-titanium waffle vanes visible in interstage_cam
    vane_geoms: list[str] = []
    vane_len = min(span_m, chord_m) * 0.52
    for v_idx, (vx, vy, ang) in enumerate(
        (
            (x0 + span_m * 0.25, 0.0, 0.7854),
            (x0 + span_m * 0.50, 0.0, 0.7854),
            (x0 + span_m * 0.75, 0.0, 0.7854),
            (x0 + span_m * 0.25, 0.0, -0.7854),
            (x0 + span_m * 0.50, 0.0, -0.7854),
            (x0 + span_m * 0.75, 0.0, -0.7854),
        )
    ):
        vane_geoms.append(
            f'        <geom name="fin_{idx}_vane_{v_idx}" type="box" '
            f'pos="{vx:.4f} {vy:.4f} 0" euler="0 0 {ang:.4f}" '
            f'size="{vane_len:.4f} {bar_t * 0.65:.4f} {depth_half * 0.90:.4f}" '
            'material="titanium_mat" contype="0" conaffinity="0"/>'
        )
    vanes_xml = "\n".join(vane_geoms)

    return (
        f'      <body name="grid_fin_{idx}" pos="{mx:.4f} {my:.4f} {fin_z_m:.4f}" '
        f'euler="0 0 {azimuth_rad:.6f}">\n'
        f'        <inertial pos="{half_span:.3f} 0 0" mass="115.0" diaginertia="28 28 12"/>\n'
        f'        <joint name="fin_{idx}_deploy" type="hinge" axis="0 1 0" '
        'range="0.0 1.62" damping="9000" armature="180"/>\n'
        f'        <joint name="fin_{idx}_hinge" type="hinge" axis="1 0 0" '
        'range="-0.65 0.65" damping="4500" armature="90"/>\n'
        f'        <geom name="fin_{idx}_hub" type="cylinder" pos="0.02 0 0" '
        'euler="0 1.570796 0" size="0.15 0.10" material="carbon_black_mat" '
        'contype="0" conaffinity="0"/>\n'
        f'        <geom name="fin_{idx}_rim_l" type="box" '
        f'pos="{xc:.4f} {-half_chord:.4f} 0" '
        f'size="{half_span:.4f} {bar_t:.4f} {depth_half:.4f}" '
        'material="titanium_mat" contype="0" conaffinity="0"/>\n'
        f'        <geom name="fin_{idx}_rim_r" type="box" '
        f'pos="{xc:.4f} {half_chord:.4f} 0" '
        f'size="{half_span:.4f} {bar_t:.4f} {depth_half:.4f}" '
        'material="titanium_mat" contype="0" conaffinity="0"/>\n'
        f'        <geom name="fin_{idx}_rim_root" type="box" '
        f'pos="{x0:.4f} 0 0" '
        f'size="{bar_t:.4f} {half_chord:.4f} {depth_half:.4f}" '
        'material="titanium_mat" contype="0" conaffinity="0"/>\n'
        f'        <geom name="fin_{idx}_rim_tip" type="box" '
        f'pos="{x1:.4f} 0 0" '
        f'size="{bar_t:.4f} {half_chord * 0.72:.4f} {depth_half:.4f}" '
        'material="titanium_mat" contype="0" conaffinity="0"/>\n'
        f"{vanes_xml}\n"
        "      </body>"
    )


def _landing_leg_body_xml(
    idx: int,
    azimuth_rad: float,
    hinge_r_m: float,
    hinge_z_m: float,
    leg_len_m: float,
    foot_r_m: float,
) -> str:
    """Build one Falcon 9 A-frame carbon-fiber Landing Leg with compliant footpad collider."""
    hx = hinge_r_m * math.cos(azimuth_rad)
    hy = hinge_r_m * math.sin(azimuth_rad)
    base_y = 0.62

    return (
        f'      <body name="leg_{idx}" pos="{hx:.4f} {hy:.4f} {hinge_z_m:.4f}" '
        f'euler="0 0 {azimuth_rad:.6f}">\n'
        f'        <inertial pos="0 0 {-leg_len_m * 0.5:.3f}" mass="520.0" '
        'diaginertia="2600 2600 180"/>\n'
        f'        <joint name="leg_{idx}_hinge" type="hinge" axis="0 -1 0" '
        'range="0.05 3.10" damping="220000" armature="2800"/>\n'
        f'        <geom name="leg_{idx}_arm_l" type="capsule" '
        f'fromto="0 {-base_y:.4f} 0 0.04 -0.10 {-leg_len_m * 0.96:.4f}" size="0.16" '
        'material="carbon_black_mat" contype="0" conaffinity="0"/>\n'
        f'        <geom name="leg_{idx}_arm_r" type="capsule" '
        f'fromto="0 {base_y:.4f} 0 0.04 0.10 {-leg_len_m * 0.96:.4f}" size="0.16" '
        'material="carbon_black_mat" contype="0" conaffinity="0"/>\n'
        f'        <geom name="leg_{idx}_blade_lower" type="capsule" '
        f'fromto="0.04 0 {-leg_len_m * 0.42:.4f} 0.04 0 {-leg_len_m:.4f}" size="0.20" '
        'material="carbon_black_mat" contype="0" conaffinity="0"/>\n'
        f'        <geom name="leg_{idx}_foot_visual" type="cylinder" '
        f'pos="0.04 0 {-leg_len_m:.4f}" size="{foot_r_m * 0.85:.4f} 0.08" '
        'material="titanium_mat" contype="0" conaffinity="0"/>\n'
        f'        <geom name="leg_{idx}_foot" type="sphere" '
        f'pos="0 0 {-leg_len_m:.4f}" size="{foot_r_m:.4f}" '
        'rgba="0 0 0 0" friction="1.45 0.08 0.02" '
        'solref="0.045 1.15" contype="2" conaffinity="1"/>\n'
        "      </body>"
    )


def build_booster_mjcf_xml(
    config: AppConfig,
    pad_texture_path: Path,
    local_map_texture_path: Path | None = None,
    mid_map_texture_path: Path | None = None,
    regional_map_texture_path: Path | None = None,
) -> str:
    """Generate the Falcon-class Booster, multi-LOD KSC Earth map & circular LZ-1 MJCF XML."""
    sim = config.simulation
    booster = config.booster
    sensors = config.sensors
    lz = config.landing_zone

    dt = sim.timing.physics_dt_s
    gravity = booster.propulsion.standard_gravity_mps2

    geom = booster.geometry
    total_h = geom.total_height_m
    radius = geom.fuselage_radius_m
    com_from_base = geom.com_z_wet_from_base_m

    base_z = -com_from_base
    top_z = total_h - com_from_base
    octa_top_z = base_z + geom.octaweb_height_m
    inter_bot_z = top_z - geom.interstage_height_m

    tank_mid_z = 0.5 * (octa_top_z + inter_bot_z)
    tank_half_h = 0.5 * (inter_bot_z - octa_top_z)
    octa_mid_z = 0.5 * (base_z + octa_top_z)
    octa_half_h = 0.5 * geom.octaweb_height_m
    inter_mid_z = 0.5 * (inter_bot_z + top_z)
    inter_half_h = 0.5 * geom.interstage_height_m

    initial_mass = booster.mass.dry_mass_kg + booster.mass.testbench_propellant_kg
    ixx = booster.mass.wet_inertia_ixx_iyy_kgm2
    izz = booster.mass.wet_inertia_izz_kgm2

    spawn_x, spawn_y = booster.spawn.testbench_xy_m
    spawn_z = booster.spawn.testbench_com_z_m

    ground_half = lz.ground.half_extent_m
    local_map_half = lz.earth_map.local_extent_m * 0.5
    mid_map_half = lz.earth_map.mid_extent_m * 0.5
    regional_map_half = lz.earth_map.regional_extent_m * 0.5
    pad_half = lz.landing_pad.radius_m
    pad_half_thick = lz.landing_pad.thickness_m * 0.5
    pad_cx, pad_cy, pad_cz = lz.landing_pad.center_m

    inter_cam = sensors.interstage_camera
    belly_cam = sensors.belly_camera
    offwidth = max(_MIN_OFFSCREEN_BUFFER_PX, inter_cam.width_px, belly_cam.width_px)
    offheight = max(_MIN_OFFSCREEN_BUFFER_PX, inter_cam.height_px, belly_cam.height_px)

    # Interstage camera looks down along the fuselage (`-Z_B`) tilted inward toward the
    # rocket centerline so the white tank, grid fins, and deploying legs frame cleanly
    # along the left side without obstructing the HUD center reticle or clipping znear.
    icx, icy, icz = inter_cam.mount_position_m
    bcx, bcy, bcz = belly_cam.mount_position_m

    r_horiz = math.hypot(icx, icy)
    rad_x = (icx / r_horiz) if r_horiz > 1e-6 else 1.0
    rad_y = (icy / r_horiz) if r_horiz > 1e-6 else 0.0
    tan_x, tan_y = -rad_y, rad_x  # Tangential horizontal axis (orthogonal to radial)

    inward_rad = max(0.0, (90.0 - inter_cam.pitch_down_deg)) * _DEGREES_TO_RADIANS
    # Camera looks along `-cam_z = (-sin(inw)*rad, -cos(inw)*Z)` -> `cam_z = (+sin*rad, +cos*Z)`.
    # Set `cam_x` radially outward (`+cos*rad, -sin*Z`) so the fuselage sits neatly on the LEFT,
    # and `cam_y = cam_z x cam_x = (tan_x, tan_y, 0)` (horizon/landscape across the frame).
    cx_x = math.cos(inward_rad) * rad_x
    cx_y = math.cos(inward_rad) * rad_y
    cx_z = -math.sin(inward_rad)
    inter_xyaxes = f"{cx_x:.6f} {cx_y:.6f} {cx_z:.6f} {tan_x:.6f} {tan_y:.6f} 0.000000"
    belly_xyaxes = "0 -1 0 1 0 0"

    fins_xml = "\n".join(
        _grid_fin_body_xml(
            idx=i,
            azimuth_rad=az,
            fuselage_radius_m=radius,
            fin_z_m=booster.surfaces.grid_fin_z_from_com_m,
            span_m=booster.surfaces.grid_fin_span_m,
            chord_m=booster.surfaces.grid_fin_chord_m,
        )
        for i, az in enumerate(_AZIMUTH_ANGLES_RAD)
    )

    legs_xml = "\n".join(
        _landing_leg_body_xml(
            idx=i,
            azimuth_rad=az,
            hinge_r_m=booster.landing_legs.hinge_radial_offset_m,
            hinge_z_m=booster.landing_legs.hinge_z_from_com_m,
            leg_len_m=booster.landing_legs.leg_length_m,
            foot_r_m=booster.landing_legs.footpad_radius_m,
        )
        for i, az in enumerate(_AZIMUTH_ANGLES_RAD)
    )

    fin_actuators_xml = "\n".join(
        f'    <position name="fin_{i}_deploy_act" joint="fin_{i}_deploy" kp="850000" kv="65000"/>\n'
        f'    <position name="fin_{i}_act" joint="fin_{i}_hinge" kp="350000" kv="28000"/>'
        for i in range(4)
    )
    leg_actuators_xml = "\n".join(
        f'    <position name="leg_{i}_act" joint="leg_{i}_hinge" kp="14000000" kv="2100000"/>'
        for i in range(4)
    )

    nozzle_len = geom.nozzle_length_m
    nozzle_r = geom.nozzle_exit_radius_m
    outer_bell_ring_r = radius * 0.68
    outer_bells_xml = "\n".join(
        f'      <geom name="merlin_outer_{i}" type="cylinder" '
        f'pos="{outer_bell_ring_r * math.cos(i * math.pi / 4.0):.4f} '
        f'{outer_bell_ring_r * math.sin(i * math.pi / 4.0):.4f} '
        f'{base_z - 0.40 * nozzle_len:.4f}" '
        f'size="{nozzle_r * 0.68:.4f} {0.42 * nozzle_len:.4f}" '
        'material="titanium_mat" contype="0" conaffinity="0"/>'
        for i in range(8)
    )
    rad_site = sensors.radar_altimeter.site_name
    rad_sensor = sensors.radar_altimeter.sensor_name
    tex_posix = pad_texture_path.as_posix()

    map_assets_xml = ""
    map_geoms_xml = ""
    if regional_map_texture_path is not None:
        reg_posix = regional_map_texture_path.as_posix()
        map_assets_xml += (
            f'    <texture name="cape_regional_tex" type="2d" file="{reg_posix}"/>\n'
            '    <material name="cape_regional_mat" texture="cape_regional_tex" '
            'texuniform="false" texrepeat="1 1" reflectance="0" specular="0"/>\n'
        )
        map_geoms_xml += (
            f'    <geom name="cape_regional_map" type="box" pos="0 0 -0.24" '
            f'size="{regional_map_half:.2f} {regional_map_half:.2f} 0.04" '
            'material="cape_regional_mat" contype="0" conaffinity="0"/>\n'
        )
    if mid_map_texture_path is not None:
        mid_posix = mid_map_texture_path.as_posix()
        map_assets_xml += (
            f'    <texture name="cape_mid_tex" type="2d" file="{mid_posix}"/>\n'
            '    <material name="cape_mid_mat" texture="cape_mid_tex" '
            'texuniform="false" texrepeat="1 1" reflectance="0" specular="0"/>\n'
        )
        map_geoms_xml += (
            f'    <geom name="cape_mid_map" type="box" pos="0 0 -0.14" '
            f'size="{mid_map_half:.2f} {mid_map_half:.2f} 0.04" '
            'material="cape_mid_mat" contype="0" conaffinity="0"/>\n'
        )
    if local_map_texture_path is not None:
        loc_posix = local_map_texture_path.as_posix()
        map_assets_xml += (
            f'    <texture name="cape_local_tex" type="2d" file="{loc_posix}"/>\n'
            '    <material name="cape_local_mat" texture="cape_local_tex" '
            'texuniform="false" texrepeat="1 1" reflectance="0" specular="0"/>\n'
        )
        map_geoms_xml += (
            f'    <geom name="cape_local_map" type="box" pos="0 0 -0.045" '
            f'size="{local_map_half:.2f} {local_map_half:.2f} 0.04" '
            'material="cape_local_mat" contype="0" conaffinity="0"/>\n'
        )

    return (
        '<mujoco model="boosterlanding_phase0">\n'
        '  <compiler angle="radian" coordinate="local"/>\n'
        f'  <option timestep="{dt:.6f}" gravity="0 0 {-gravity:.5f}" integrator="RK4"/>\n\n'
        '  <statistic extent="50.0"/>\n\n'
        "  <visual>\n"
        '    <quality shadowsize="0" offsamples="0"/>\n'
        '    <map znear="0.004" zfar="900.0" haze="0"/>\n'
        f'    <global offwidth="{offwidth}" offheight="{offheight}"/>\n'
        '    <headlight diffuse="0.80 0.82 0.86" ambient="0.46 0.48 0.52" '
        'specular="0 0 0"/>\n'
        "  </visual>\n\n"
        "  <asset>\n"
        '    <texture type="skybox" builtin="gradient" rgb1="0.01 0.04 0.12" '
        'rgb2="0.00 0.00 0.01" width="64" height="64"/>\n'
        f"{map_assets_xml}"
        f'    <texture name="lz1_pad_tex" type="2d" file="{tex_posix}"/>\n'
        '    <material name="lz1_pad_mat" texture="lz1_pad_tex" '
        'texuniform="false" texrepeat="1 1" reflectance="0" specular="0"/>\n'
        '    <material name="tank_white_mat" rgba="0.93 0.95 0.98 1.0" '
        'reflectance="0" specular="0.1"/>\n'
        '    <material name="carbon_black_mat" rgba="0.10 0.12 0.16 1.0" '
        'reflectance="0" specular="0.05"/>\n'
        '    <material name="titanium_mat" rgba="0.46 0.51 0.58 1.0" '
        'reflectance="0" specular="0.2"/>\n'
        '    <material name="plume_mat" rgba="1.00 0.62 0.14 0.78" '
        'emission="0.85" reflectance="0" specular="0"/>\n'
        "  </asset>\n\n"
        "  <worldbody>\n"
        '    <light name="sun_light" directional="true" pos="40 30 120" dir="-0.30 -0.22 -1" '
        'diffuse="0.90 0.92 0.96" specular="0 0 0" castshadow="false"/>\n'
        f'    <geom name="ground" type="plane" pos="0 0 -0.35" '
        f'size="{ground_half:.2f} {ground_half:.2f} 0.1" rgba="0.01 0.03 0.07 1.0" '
        'contype="1" conaffinity="3"/>\n'
        f"{map_geoms_xml}\n"
        f'    <body name="landing_pad" pos="{pad_cx:.4f} {pad_cy:.4f} {pad_cz:.4f}">\n'
        f'      <geom name="pad_geom" type="box" '
        f'size="{pad_half:.4f} {pad_half:.4f} {pad_half_thick:.4f}" '
        'material="lz1_pad_mat" friction="1.45 0.08 0.02" contype="1" conaffinity="3"/>\n'
        "    </body>\n\n"
        f'    <body name="booster" pos="{spawn_x:.4f} {spawn_y:.4f} {spawn_z:.4f}">\n'
        '      <freejoint name="booster_freejoint"/>\n'
        f'      <inertial pos="0 0 0" mass="{initial_mass:.2f}" '
        f'diaginertia="{ixx:.1f} {ixx:.1f} {izz:.1f}"/>\n'
        f'      <geom name="booster_hull_collider" type="cylinder" '
        f'pos="0 0 {0.5 * (base_z + top_z):.4f}" '
        f'size="{radius:.4f} {0.5 * total_h:.4f}" '
        'rgba="0 0 0 0" friction="0.9 0.05 0.01" contype="2" conaffinity="1"/>\n'
        f'      <geom name="octaweb_hull" type="cylinder" '
        f'pos="0 0 {octa_mid_z:.4f}" size="{radius * 1.02:.4f} {octa_half_h:.4f}" '
        'material="carbon_black_mat" contype="0" conaffinity="0"/>\n'
        f'      <geom name="propellant_tank_hull" type="cylinder" '
        f'pos="0 0 {tank_mid_z:.4f}" size="{radius:.4f} {tank_half_h:.4f}" '
        'material="tank_white_mat" contype="0" conaffinity="0"/>\n'
        f'      <geom name="interstage_hull" type="cylinder" '
        f'pos="0 0 {inter_mid_z:.4f}" size="{radius * 1.01:.4f} {inter_half_h:.4f}" '
        'material="carbon_black_mat" contype="0" conaffinity="0"/>\n'
        f"{outer_bells_xml}\n\n"
        f'      <body name="tvc_nozzle" pos="0 0 {base_z:.4f}">\n'
        '        <inertial pos="0 0 -0.6" mass="480.0" diaginertia="180 180 90"/>\n'
        '        <joint name="tvc_pitch_joint" type="hinge" axis="0 1 0" '
        'range="-0.25 0.25" damping="9000" armature="220"/>\n'
        '        <joint name="tvc_yaw_joint" type="hinge" axis="1 0 0" '
        'range="-0.25 0.25" damping="9000" armature="220"/>\n'
        f'        <geom name="merlin_bell" type="cylinder" '
        f'pos="0 0 {-0.5 * nozzle_len:.4f}" '
        f'size="{nozzle_r:.4f} {0.5 * nozzle_len:.4f}" '
        'material="titanium_mat" contype="0" conaffinity="0"/>\n'
        f'        <geom name="exhaust_plume" type="capsule" '
        f'fromto="0 0 {-nozzle_len:.4f} 0 0 {-nozzle_len - 2.6:.4f}" '
        'size="0.44" material="plume_mat" contype="0" conaffinity="0"/>\n'
        "      </body>\n\n"
        f"{fins_xml}\n\n"
        f"{legs_xml}\n\n"
        '      <site name="imu_site" pos="0 0 0" size="0.05"/>\n'
        f'      <site name="{rad_site}" pos="{bcx:.4f} {bcy:.4f} {bcz:.4f}" '
        'zaxis="0 0 -1" size="0.04"/>\n'
        f'      <camera name="{inter_cam.name}" pos="{icx:.4f} {icy:.4f} {icz:.4f}" '
        f'xyaxes="{inter_xyaxes}" fovy="{inter_cam.fovy_deg:.2f}"/>\n'
        f'      <camera name="{belly_cam.name}" pos="{bcx:.4f} {bcy:.4f} {bcz:.4f}" '
        f'xyaxes="{belly_xyaxes}" fovy="{belly_cam.fovy_deg:.2f}"/>\n'
        "    </body>\n"
        "  </worldbody>\n\n"
        "  <actuator>\n"
        '    <position name="tvc_pitch_act" joint="tvc_pitch_joint" kp="420000" kv="32000"/>\n'
        '    <position name="tvc_yaw_act" joint="tvc_yaw_joint" kp="420000" kv="32000"/>\n'
        f"{fin_actuators_xml}\n"
        f"{leg_actuators_xml}\n"
        "  </actuator>\n\n"
        "  <sensor>\n"
        '    <accelerometer name="imu_accel" site="imu_site"/>\n'
        '    <gyro name="imu_gyro" site="imu_site"/>\n'
        f'    <rangefinder name="{rad_sensor}" site="{rad_site}"/>\n'
        "  </sensor>\n"
        "</mujoco>\n"
    )
