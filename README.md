<div align="center">

# Booster Landing Sim

**Autonomous Orbital Rocket Booster Recovery Sandbox — Inspired by SpaceX Falcon 9 Block 5**

[![Status: Heavy Development](https://img.shields.io/badge/Status-Heavy%20Development-F59E0B?style=for-the-badge)](./README.md#roadmap--engineering-phases)
[![MuJoCo](https://img.shields.io/badge/MuJoCo-3.2%2B%206--DoF-0F52BA?style=for-the-badge)](https://mujoco.org/)
[![C++20](https://img.shields.io/badge/C%2B%2B20-Parallel%20Physics-00599C?style=for-the-badge&logo=cplusplus&logoColor=white)](./native/cpp_physics)
[![Python](https://img.shields.io/badge/Python-3.12%2B-3776AB?style=for-the-badge&logo=python&logoColor=white)](https://www.python.org/)
[![FastAPI](https://img.shields.io/badge/FastAPI-WebSocket%20%2B%20MsgPack-009688?style=for-the-badge&logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com/)
[![Next.js](https://img.shields.io/badge/Next.js-15%20%7C%20React%2019-000000?style=for-the-badge&logo=nextdotjs&logoColor=white)](https://nextjs.org/)
[![Three.js](https://img.shields.io/badge/Three.js-Planet--Scale%20Twin-049EF4?style=for-the-badge&logo=threedotjs&logoColor=white)](https://threejs.org/)
[![OpenCV](https://img.shields.io/badge/OpenCV-ArUco%20%26%20Pad%20Vision-5C3EE8?style=for-the-badge&logo=opencv&logoColor=white)](https://opencv.org/)
[![PyTorch / RL](https://img.shields.io/badge/RL-Gymnasium%20%7C%20PPO%20%7C%20ONNX-EE4C2C?style=for-the-badge&logo=pytorch&logoColor=white)](https://pytorch.org/)
[![CVXPY](https://img.shields.io/badge/GNC-CVXPY%20G--FOLD-8B5CF6?style=for-the-badge)](https://www.cvxpy.org/)
[![MLflow](https://img.shields.io/badge/MLOps-MLflow%20%7C%20Parquet-0194E2?style=for-the-badge&logo=mlflow&logoColor=white)](https://mlflow.org/)
[![Docker](https://img.shields.io/badge/Docker-arm64%20%7C%20amd64-2496ED?style=for-the-badge&logo=docker&logoColor=white)](https://www.docker.com/)

<br />

`BoosterLanding-Sim` is an OS-agnostic, reproducible **6-DoF autonomous rocket landing experimentation sandbox** modeled after the **SpaceX Falcon 9 Block 5** orbital recovery profile. Designed as an end-to-end research and engineering testbed, it unites high-fidelity **MuJoCo** rigid-body physics, atmospheric reentry aerothermodynamics and plasma blackout, multi-scale **Computer Vision** landing-pad recognition, a planet-scale **Three.js** digital twin, and disciplined **MLOps** telemetry pipelines to train, benchmark, and audit **Reinforcement Learning (`PPO` / `SAC` / `Residual RL`)** and **Convex Optimal Control (`G-FOLD`)** landing policies across both terrestrial (`LZ-1`) and 6-DoF ocean droneship (`ASDS-01`) recovery targets.

<br />

<img src="./media/gifs/04_replay_and_audit.gif" alt="BoosterLanding-Sim — Full Orbital Launch LC-39A to 70 km Stage 2 Separation, MVac Ignition & RTLS Boostback" width="100%" />

**[Watch the Full Walkthrough Video (`media/demo.mp4`)](./media/demo.mp4)** · **[Quick Start](#quick-start--launch)** · **[Visual Showcase](#visual-showcase--screenshots)** · **[Engineering Roadmap](#roadmap--engineering-phases)**

</div>

> [!WARNING]
> **Active & Heavy Development:** `BoosterLanding-Sim` is currently under heavy, active development. The 6-DoF MuJoCo simulation core, 3D Digital Twin, and 4-screen Mission Control cockpit are functional, while advanced GNC (`G-FOLD`), Vision-in-the-Loop, Reinforcement Learning (`PPO` / `SAC` / `Residual RL`), and MLOps qualification pipelines are still being built out. APIs, WebSocket telemetry schemas, physics parameters, and flight-plan formats are evolving rapidly and may introduce breaking changes between phases.

---

## Table of Contents

1. [Architecture & Tech Stack](#architecture--tech-stack)
2. [Quick Start & Launch](#quick-start--launch)
3. [Performance, Thermal Efficiency & C++20 Engine](#performance-thermal-efficiency--c20-engine)
4. [Implemented Features](#implemented-features)
5. [Visual Showcase & Screenshots](#visual-showcase--screenshots)
6. [Roadmap & Engineering Phases](#roadmap--engineering-phases)
7. [Future Development & Research Lines](#future-development--research-lines)
8. [Developer Quality Gates](#developer-quality-gates)

---

## Architecture & Tech Stack

The platform follows **Clean Architecture** with strict layer isolation: headless MuJoCo + OSMesa physics (`sim_core`) is completely decoupled from the lightweight async gateway (`api`) and the browser cockpit (`web`), enabling both real-time 6-DoF live flight and zero-MuJoCo Parquet flight-recorder replay on `arm64` (Apple Silicon) and `amd64`.

| Layer | Technologies | Responsibilities |
| :--- | :--- | :--- |
| **Native Parallel Core (`native/cpp_physics`)** | C++20, `std::thread` Pool, Zero-Copy `ctypes` ABI v2 | Zero-dependency native shared library (`libbooster_cpp_physics`) with exact `< 0.5%` Python parity: 7-layer 1976 US Standard Atmosphere, $C^1$ PCHIP Mach 0–7 aero & shifting CP, dynamic CoM/inertia, pressure-dependent propulsion, Sutton–Graves heating, Langmuir plasma $f_p$, slosh, ASDS waves, and multi-threaded vectorized RL/Monte Carlo batches (`16M+` steps/sec). |
| **Physics & Vision Core (`sim_core`)** | Python 3.12+, MuJoCo 3.2+ (`glfw` GPU / OSMesa), NumPy, OpenCV, PyArrow | 200 Hz 6-DoF booster dynamics (`50 Hz × 4` batched substeps + idle auto-pause), 3D Dryden wind shear, 6-DoF ocean waves, 9-Merlin cluster & fuel slosh, crush-core legs, lazy offscreen cameras, multi-scale ArUco pad vision, ZSTD Parquet/JSONL flight recorder. |
| **Gateway & Telemetry (`api`)** | FastAPI, Uvicorn (`uvloop` + `httptools`), Pydantic v2, MessagePack, WebSockets, GZip | Zero-MuJoCo REST/WS gateway (`:8200`), on-demand upstream relays, drop-oldest backpressure queues, binary MessagePack telemetry & JPEG camera streaming, ETag-cached Esri satellite tiles, isolated-process Mission Builder API. |
| **Cockpit & Digital Twin (`web`)** | Next.js 15, React 19, TypeScript 5.7, Three.js (GLSL + HDR Bloom), Tailwind CSS, Vitest | Zero-scroll 4-screen Mission Control UI (`:3200`): `60/30 FPS` thermal cap toggle, Reentry HUD + 60 FPS 3D NavBall, planet-scale Earth Digital Twin (multi-LOD KSC/LC-39A imagery), Stage 1/Stage 2 orbital switcher, Keplerian 360° orbit propagator, volumetric VFX, Replay & Audit studio. |
| **ML, RL & MLOps Pipeline** | Gymnasium, Stable-Baselines3, PyTorch, ONNX Runtime, CVXPY, MLflow | Reproducible Parquet episode datasets, config-hashed experiments, deterministic seeds, upcoming 4-stage Curriculum PPO/SAC + Hybrid Convex-Residual ONNX policies and Monte Carlo qualification. |

---

## Quick Start & Launch

Default ports are **`WEB_PORT=3200`** (Cockpit UI) and **`API_PORT=8200`** (FastAPI Gateway).

### Option 1 — Full Live Simulation Stack (Recommended)

Runs headless MuJoCo + OSMesa (`sim_core`), the FastAPI gateway (`api`), and the Next.js + Three.js cockpit (`web`):

```bash
cp .env.example .env
DOCKER_BUILDKIT=1 docker compose --profile phase0 up --build -d
```

Open **[http://localhost:3200](http://localhost:3200)** in your browser (API docs at `http://localhost:8200/docs`).

### Option 2 — Zero-MuJoCo Replay & Audit Mode

Explore all 5 pre-recorded 6-DoF Falcon 9 flight profiles (`2.5 km RTLS`, `10 km Supersonic`, `75 km / 8,000 km/h Reentry`, `ASDS-01 Ocean Droneship`, and `Full Orbital Launch LC-39A -> LZ-1`) without running MuJoCo:

```bash
DOCKER_BUILDKIT=1 docker compose --profile replay up --build -d
```

### Option 3 — Native Apple Silicon / Host Mode (Lowest Heat & Zero Docker VM)

For daily local development on macOS Apple Silicon (or Linux hosts), run the compiled **C++20 physics library** and **MuJoCo native GPU (`MUJOCO_GL=glfw`)** directly on the host without Docker VM or CPU OSMesa overhead:

```bash
make dev-native          # Compiles C++20 core + launches native sim_core (:8001), api (:8200) & web (:3200)
make dev-native-backend  # Native host sim_core + api only
```

### Option 4 — Makefile Shortcuts

```bash
make build-cpp   # Compile native/cpp_physics C++20 shared library (< 0.5 s)
make up-phase0   # Build and start full live Docker stack in detached mode
make up-replay   # Start zero-MuJoCo replay Docker stack
make logs        # Follow container logs
make down        # Stop all services cleanly
```

---

## Performance, Thermal Efficiency & C++20 Engine

The simulation stack is engineered to stay cool and responsive on laptops (including 120 Hz Retina/ProMotion Apple Silicon machines) while scaling cleanly to high-throughput parallel RL workloads:

| Optimization Layer | Implemented Technique | Measured Impact |
| :--- | :--- | :--- |
| **WebGL GPU & Thermal Control (`web`)** | Top-bar **`60 FPS` ↔ `30 FPS` (Eco)** cap toggle, adaptive DPR (`1.5` / `1.25`), `2×` HalfFloat MSAA, `powerPreference: "default"`, hidden-tab `rAF` pause, pre-allocated zero-GC `Line2` buffers, `<canvas>` sparklines, and decoupled 60 FPS NavBall SLERP. | **-81.6 % GPU load** at `60 FPS` and **-93.6 %** at `30 FPS` Eco vs. uncapped 120 Hz ProMotion (`4×` MSAA, DPR `1.75`). |
| **Simulation Core (`sim_core`)** | **`50 Hz × 4` batched substepping** (exact 200 Hz physics with 4× fewer VM wakeups), **deep idle auto-pause** (`physics_idle` after 3 s with 0 live clients), lazy on-demand OSMesa rendering, batched dual-camera `mj_forward`, and parallel OpenCV encoding. | **-25 % to -31 % active CPU** in Docker; **~0.1 % CPU (-99 %)** when in Replay & Audit or idle. |
| **Native Apple Silicon Dev (`Makefile`)** | `make dev-native` runs `sim_core` with native macOS GPU (`MUJOCO_GL=glfw`) instead of CPU OSMesa, eliminating Docker Linux VM overhead. | **-100 % Docker VM overhead** and zero software OpenGL rendering. |
| **Parallel C++20 Physics (`native/cpp_physics`)** | Zero-dependency **C++20** shared library + persistent `std::thread` pool (`ParallelBoosterEnvBatch`) with zero-copy `ctypes` NumPy buffers (auto-releasing the Python GIL), built natively or via multi-stage `cpp-builder` in Docker. | **`85.8×` faster** than Python in 256-env parallel batches (**`16.4M+` steps/sec** sustained across 15 cores on Apple Silicon). |
| **Transport & Storage (`api` / `sim_core`)** | Binary **MessagePack** telemetry + raw binary JPEG camera frames (zero Base64 bloat), `uvloop` + `httptools`, on-demand WS hubs, GZip API compression, ETag satellite tile caching, `ProcessPoolExecutor` Mission Builder, and columnar ZSTD Parquet reads. | Eliminates per-frame JSON/Base64 CPU spikes and keeps Mission Builder isolated from the live physics thread. |

---

## Implemented Features

### 1. High-Fidelity 6-DoF Aerospace Physics & Environment (`sim_core`)
- **Articulated Falcon 9 Block 5 Booster:** 2-axis gimbaled Merlin TVC, variable propellant mass depletion with shifting CoM/inertia tensor, 4 actuated cast-titanium Grid Fins with real AoA & dynamic-pressure ($q$) aerodynamic torques, 6-channel cold-gas nitrogen ($\text{N}_2$) RCS thrusters, and 4 shock-absorbing landing legs with irreversible honeycomb **Crush-Core** damage modeling ($v_z > 2.2\text{ m/s}$).
- **9-Merlin Propulsion Cluster & Fault Injection:** Live switching between **1 / 3 / 9 active Merlin 1D engines**, single-engine-out (`ENG-OUT`) asymmetric torque fault injection, and internal **LOX/RP-1 propellant sloshing** dynamics.
- **Atmospheric & Marine Disturbances:** Layered **3D Dryden wind shear (`0–15 km`)** and gusts, plus synchronized **6-DoF Atlantic ocean wave heave, pitch, and roll** driving the offshore **ASDS-01** recovery platform.
- **7-Layer 1976 US Standard Atmosphere (`0–86 km`) & Inverse-Square Gravity:** Full geopotential altitude, ambient $T_a, P_a, \rho$, Sutherland dynamic viscosity $\mu$, speed of sound $a$, and inverse-square $g(h)$ validated `< 0.1%` against NASA/ICAO 1976 tables across both Python and C++20.
- **Pressure-Dependent Merlin Propulsion, Dynamic CoM/Inertia & `FLAMEOUT`:** Ambient-pressure-interpolated thrust $T(P_a)$ and $I_{\text{sp}}(P_a)$ (sea-level → vacuum), real Merlin deep-throttle floor ($u_{\text{th}} \in \{0\} \cup [0.40, 1.0]$), 200 Hz MuJoCo updates of `body_mass`, axial `body_ipos` ($z_{\text{CoM}}$), and `body_inertia` ($\mathbf{I}$), verified against the Tsiolkovsky rocket equation.
- **Compressible Mach `0–7` Aerodynamics & Grid-Fin Glide SAS:** $C^1$-smooth Fritsch–Carlson PCHIP curves for axial drag $C_A(M, \alpha)$ (transonic wave-drag peak at Mach 1.05), slender-body normal force $C_N(\alpha, M)$, shifting Center of Pressure $z_{\text{CP}}(M)$, restoring $(z_{\text{CP}} - z_{\text{CoM}})$ moments, engine-off grid-fin + $\text{N}_2$ RCS glide stabilization, and explicit mission `aero_moment_profile` (`full` vs. `fins_only`).
- **Shock-Layer Plasma Frequency $f_p$ & Aerothermal Audit Events:** Sutton–Graves stagnation heating with SRP Entry Burn attenuation, lumped TPS radiative cooling, real-gas stagnation temperature $T_0$, YAML-configured Saha electron density $n_e(T_0, \rho)$, Langmuir cutoff frequency $f_p$ [GHz] vs. GPS L1 (`1.57542 GHz`), optical plasma perimeter bloom on `interstage_cam` / `belly_cam`, and automated `MAX_Q_REACHED`, `PLASMA_BLACKOUT_ENTERED`, `PLASMA_BLACKOUT_CLEARED`, and `TPS_OVERHEAT_WARNING` audit events.

### 2. Planet-Scale 3D Digital Twin, Orbital Mechanics & Volumetric VFX (`web`)
- **Curved 3D Earth (`R = 6,371 km`) & Pitch-Black Space:** Seamless multi-LOD Esri monochrome satellite imagery from full-planet orbital view down to Cape Canaveral (`LZ-1`, `1.8 km` zoom-17) and historic **Apollo / Saturn V Launch Complex 39A (`LC-39A`, `2.4 km` zoom-17, `14.93 km` NW of `LZ-1`)**, framed by an analytical curved Rayleigh horizon limb and obsidian starry deep space.
- **Full 300 km LEO Orbital Launch, Fairing Split & Satellite Deployment:** Dedicated 3D **LC-39A** pad with smooth 60 FPS retracting 58 m Strongback tower & hold-down clamps, plus a 6-DoF **Stage 2** with incandescent radiative **Merlin Vacuum (MVac)** nozzle, **split composite fairing clamshells** separating cleanly in vacuum, and an articulated **communications satellite** (octagonal bus, parabolic tripod dish, and twin telescoping **3×5 cyan folding solar array wings**).
- **Analytical Two-Body Keplerian 360° Orbit Propagator:** Above `100 km` (and throughout Stage 2 orbital insertion), switches automatically to an exact two-body Keplerian conic propagator that grows smoothly across the globe during MVac burn and **closes hermetically into a full 360° LEO ring around Earth** upon achieving orbital velocity (`300 km`, `7.72 km/s`).
- **Procedural PBR Materials & Volumetric Shaders:** Procedural Falcon 9 fuselage bump/roughness maps (LOX/RP-1 tank seams, raceways, brushed titanium legs/fins), **GLSL Mach Shock Diamonds** transitioning to a **SpaceX Vacuum Jellyfish** expansion plume, ACES Filmic tone mapping + NaN-safe half-resolution **selective HDR bloom**, 6-channel cold-gas white RCS jets, velocity-aligned Prandtl–Glauert Mach 1.0 vapor cone, crimson reentry plasma + sparks, radial pad steam/sea spray, and progressive fuselage soot darkening.

### 3. Mission Control Cockpit, Sensors & Replay Studio
- **Top Avionics Bar:** Live propellant gauge, `ARM PROPULSION`, FTS master caution, binary `BIN`/`CAM`/`CMD` telemetry pills, `+ Builder`, `Studio →`, and an instant **`60 FPS` ↔ `30 FPS` Eco** frame-rate cap toggle.
- **Screen 1 — Reentry HUD:** Full-screen onboard video overlay with `-90°..+90°` pitch ladder, vertical/horizontal velocity & altitude tapes, VSI, `TWR`/`TTI`, live Belly Cam PiP, **60 FPS 3D KSP-style NavBall PFD** with 8 SAS vector modes (`STAB`, `PRO`, `RET`, `LZ-1`, `NRM`, `ANRM`, `RAD+`, `RAD-`), `OVR` attitude-limit override, and stepped Merlin throttle deck.
- **Screen 2 — 3D Booster Twin:** Interactive camera presets (`Free Orbit`, `Follow`, `LZ-1 Pad`/`ASDS-01 Deck`, `Top-Down`, `KSC Coast`, `Full Earth`), live **Mach/heat-flux vertex-colored flown trajectory ribbon** + predicted ballistic/Keplerian arc + apogee/impact markers, mutually exclusive magenta planned `Trajectory` overlay, and translucent in-viewport `<canvas>` `Telemetry` charts & onboard 3D PiP cameras (`Interstage`, `Belly`, `Upper Stage`).
- **Screen 3 — Sensors & Cams:** Dual live GPU/OSMesa optical feeds with optical reentry plasma edge glow and real-time **OpenCV multi-scale ArUco pad lock** (`4` macro + `4` micro markers), 6-axis IMU, radar altimeter, aerothermal/slosh/sea-state readouts, and 5 real-time Flight Data Recorder charts including **Plasma Frequency [GHz] vs. GPS L1 Cutoff (`1.58 GHz`)** with live `RF BLACKOUT` / `GPS LOCK` annunciators.
- **Screen 4 — Replay & Audit + Mission Builder:** 5 built-in 6-DoF flight plans (up to full `573 t` Apollo LC-39A launch -> `70 km / 8,000 km/h` MECO -> parallel **`STAGE 1 · BOOSTER` LZ-1 RTLS** & **`STAGE 2 · ORBIT 300 KM` fairing/satellite/solar deployment** with live broadcast stream switching), interactive SpaceX-style **Flight Plan Diagrams** (including a dedicated 8-phase 300 km LEO orbital diagram) & 3-card phase carousel, animated **`Hide Panel` / `Show Panel`** full-width webcast toggle, and the **`+ Builder`** modal for launching or saving custom flight scenarios.

---

## Visual Showcase & Screenshots

> **Full Video Walkthrough:** Download or play the complete end-to-end simulation recording directly at **[`media/demo.mp4`](./media/demo.mp4)**.

### Live & Replay Screen Demos (GIFs & Short MP4 Clips)

<table>
  <tr>
    <th width="50%">1. Reentry HUD — Live Hoverslam & 3D NavBall</th>
    <th width="50%">2. 3D Booster Twin — Live LZ-1 Touchdown</th>
  </tr>
  <tr>
    <td>
      <img src="./media/gifs/01_reentry_hud.gif" alt="Reentry HUD Live Soft Landing on LZ-1" width="100%" /><br />
      <sub>Live Hoverslam onto <code>LZ-1</code> with 3D NavBall, Belly Vision ArUco lock &amp; <code>SOFT_LANDING</code> — <a href="./media/videos/01_reentry_hud.mp4">MP4 (9.4 s)</a></sub>
    </td>
    <td>
      <img src="./media/gifs/02_booster_twin_3d.gif" alt="3D Booster Twin Live Landing" width="100%" /><br />
      <sub>Real-time 6-DoF digital twin, pad dust plume, RCS pulses &amp; 4-leg <code>SOFT_LANDING</code> — <a href="./media/videos/02_booster_twin_3d.mp4">MP4 (9.4 s)</a></sub>
    </td>
  </tr>
  <tr>
    <th>3. Sensors &amp; Cams — ArUco Pad Lock &amp; Live Charts</th>
    <th>4. Replay &amp; Audit — 70 km Stage Sep, MVac &amp; Full-Width View</th>
  </tr>
  <tr>
    <td>
      <img src="./media/gifs/03_sensors_and_cams.gif" alt="Sensors and Cams ArUco Lock and Telemetry" width="100%" /><br />
      <sub>Dual OSMesa feeds, live ArUco <code>M#0–M#3</code> lock, IMU/radar &amp; <code>SOFT_LANDING</code> — <a href="./media/videos/03_sensors_and_cams.mp4">MP4 (9.4 s)</a></sub>
    </td>
    <td>
      <img src="./media/gifs/04_replay_and_audit.gif" alt="Replay and Audit 15s Stage 2 Separation and MVac Ignition" width="100%" /><br />
      <sub>Animated <code>Hide Panel</code>, zoomed-out Stage 2 separation + MVac plume, RCS flip &amp; Boostback — <a href="./media/videos/04_replay_and_audit.mp4">MP4 (15.0 s)</a></sub>
    </td>
  </tr>
</table>

### Component & Feature Gallery

<table>
  <tr>
    <th width="50%">Reentry HUD Onboard Camera &amp; Avionics Overlay</th>
    <th width="50%">3D KSP NavBall, SAS Modes &amp; Flight Deck</th>
  </tr>
  <tr>
    <td align="center">
      <img src="./media/screenshots/02_reentry_hud_cam.png" alt="Reentry HUD Onboard Camera and Pitch Ladder" width="100%" /><br />
      <sub>Pitch ladder (<code>-90°..+90°</code>), velocity/AGL tapes, VSI, TWR/TTI, TVC gimbal &amp; Belly Cam (<code>5/8</code> ArUco lock).</sub>
    </td>
    <td align="center">
      <img src="./media/screenshots/01_navball_and_controls.png" alt="3D KSP NavBall and Flight Controls" width="68%" /><br />
      <sub>3D NavBall PFD, 8 SAS hold vectors, stepped Merlin throttle, <code>1M/3M/9M/ENG-OUT</code> &amp; FTS.</sub>
    </td>
  </tr>
  <tr>
    <th>3D Booster Digital Twin (Cape Canaveral LZ-1)</th>
    <th>Sensors, Dual Optical Vision &amp; Flight Data Recorder</th>
  </tr>
  <tr>
    <td align="center">
      <img src="./media/screenshots/03_digital_twin_3d.png" alt="3D Booster Digital Twin over LZ-1" width="100%" /><br />
      <sub>Curved multi-LOD satellite KSC terrain, flown path, predicted impact ring &amp; 4-leg touchdown flare.</sub>
    </td>
    <td align="center">
      <img src="./media/screenshots/04_sensors_and_telemetry.png" alt="Sensors, ArUco Detection and Telemetry Charts" width="100%" /><br />
      <sub><code>Interstage</code> &amp; <code>Belly</code> cameras with ArUco bounding boxes, sensor readouts &amp; 4 live telemetry plots.</sub>
    </td>
  </tr>
  <tr>
    <th>Replay Flight Plans Selector &amp; Phase Carousel</th>
    <th>Mission Builder — Custom Scenario Studio</th>
  </tr>
  <tr>
    <td align="center">
      <img src="./media/screenshots/05_replay_flight_plans_panel.png" alt="Replay Flight Plans Panel and Phase Carousel" width="68%" /><br />
      <sub>5 built-in 6-DoF missions, speed selector (<code>0.5x–8x</code>), 3-card phase carousel &amp; interactive timeline.</sub>
    </td>
    <td align="center">
      <img src="./media/screenshots/12_mission_builder.png" alt="Custom Mission Builder Modal" width="100%" /><br />
      <sub>Configure initial kinematics, Dryden wind shear, sea state, engine faults &amp; launch live or save replay.</sub>
    </td>
  </tr>
  <tr>
    <th>Apollo LC-39A Full-Stack 9-Merlin Liftoff</th>
    <th>3-Engine Entry Burn — Crimson Plasma &amp; Thermal Soot</th>
  </tr>
  <tr>
    <td align="center">
      <img src="./media/screenshots/11_apollo_lc39a_liftoff.png" alt="Apollo LC-39A 9-Merlin Full-Stack Liftoff" width="100%" /><br />
      <sub>Georeferenced zoom-17 satellite imagery of historic Apollo Pad <code>39A</code> (<code>14.93 km</code> NW of <code>LZ-1</code>).</sub>
    </td>
    <td align="center">
      <img src="./media/screenshots/10_reentry_plasma_entry_burn.png" alt="3-Engine Entry Burn Reentry Plasma and Sparks" width="100%" /><br />
      <sub>Mach 4+ tail-first reentry bow-shock plasma shader, glowing sparks, RCS &amp; progressive tank soot.</sub>
    </td>
  </tr>
</table>

### Interactive SpaceX-Style Flight Plan Diagrams

<table>
  <tr>
    <th width="33%">Full Orbital Launch (LC-39A → LZ-1)</th>
    <th width="33%">Autonomous Ocean Recovery (ASDS-01)</th>
    <th width="33%">Falcon 9 Reentry RTLS (75 km · 8,000 km/h)</th>
  </tr>
  <tr>
    <td><img src="./media/screenshots/06_diagram_full_launch_rtls.png" alt="LC-39A to LZ-1 Flight Plan Diagram" width="100%" /></td>
    <td><img src="./media/screenshots/07_diagram_asds_ocean.png" alt="ASDS-01 Ocean Recovery Diagram" width="100%" /></td>
    <td><img src="./media/screenshots/08_diagram_reentry_75km.png" alt="75 km Falcon 9 Reentry RTLS Diagram" width="100%" /></td>
  </tr>
</table>

---

## Roadmap & Engineering Phases

The roadmap progresses horizontally from the physics & digital twin foundation (`Phase 0–1`) through optimal control and blackout vision (`Phase 2–3`) into full MLOps-backed Reinforcement Learning and Monte Carlo qualification (`Phase 4–5`):

```mermaid
flowchart LR
    P0["Phase 0 · DONE<br/>6-DoF Testbench,<br/>Dual-Cam Cockpit<br/>& Parquet Replay"]
    P1["Phase 1 · DONE<br/>US-76, Mach 0-7 Aero,<br/>Plasma f_p, C++20 Parity<br/>& 60km Reentry Suite"]
    P2["Phase 2 · NEXT<br/>Reentry FSM,<br/>CVXPY G-FOLD<br/>& Hoverslam GNC"]
    P3["Phase 3 · PLANNED<br/>Error-State EKF,<br/>GPS Blackout &<br/>CNN Pad Vision"]
    P4["Phase 4 · PLANNED<br/>Curriculum PPO/SAC,<br/>Residual ONNX RL<br/>& MLflow Studio"]
    P5["Phase 5 · PLANNED<br/>100-Seed Monte Carlo<br/>CEP-50/95, Sim2Real<br/>& Multi-Arch CI"]

    P0 --> P1 --> P2 --> P3 --> P4 --> P5

    classDef done fill:#0F52BA,stroke:#1F51FF,stroke-width:2px,color:#ffffff
    classDef active fill:#172554,stroke:#38bdf8,stroke-width:2px,color:#e0f2fe
    classDef planned fill:#0b1120,stroke:#475569,stroke-width:1.5px,color:#cbd5e1

    class P0,P1 done
    class P2 active
    class P3,P4,P5 planned
```

| Phase | Status | Scope & Core Deliverables |
| :--- | :---: | :--- |
| **Phase 0 — Foundation & Cockpit** | **Completed** | Clean Architecture `sim_core` + `api` + `web`, Docker (`arm64`/`amd64`), 6-DoF Falcon booster, dual OSMesa cams, KSP NavBall HUD, planet-scale Three.js Digital Twin, MessagePack streaming, Parquet/JSONL replay, and Mission Builder. |
| **Phase 1 — Reentry Physics & Environments** | **Completed** | 7-layer `0–86 km` 1976 US Standard Atmosphere + $g(h)$, pressure-dependent Merlin propulsion + dynamic CoM/inertia + `FLAMEOUT`, $C^1$ PCHIP Mach `0–7` aero ($C_A, C_N, z_{\text{CP}}(M)$) + engine-off grid-fin/RCS glide SAS, Langmuir plasma frequency $f_p$ vs. GPS L1 (`1.58 GHz`), optical plasma camera glow, Mach/heat 3D trail, full C++20 ABI v2 parity (`< 0.5%`), and `phase1_reentry_ballistic.yaml` multi-seed + 64-env Monte Carlo SRP validation suite. |
| **Phase 2 — Optimal GNC & G-FOLD** | **Next** | Unified autonomous reentry FSM (`ENTRY_BURN → AERO_GLIDE → HOVERSLAM → LEG_DEPLOY → TOUCHDOWN`), `cvxpy` lossless convexification **G-FOLD** powered-descent solver, and multi-actuator control allocation (RCS + Grid Fins + TVC) under strict $T_{\min} > m_{\text{dry}} g_0$ constraints. |
| **Phase 3 — Blackout Perception & ES-EKF** | **Planned** | Realistic IMU/GPS/radar sensor noise, RF/GPS dropout during ionized plasma blackout ($f_p \ge f_{\text{GPS}}$), two-stage landing-pad vision (macro ONNX CNN detector from `3.5 km` → nested ArUco `solvePnP` `6-DoF` pose), and Error-State EKF sensor fusion. |
| **Phase 4 — Curriculum RL & MLOps Studio** | **Planned** | Vectorized Gymnasium `BoosterReentryEnv`, 4-stage **Curriculum PPO / SAC** and **Hybrid Convex + Residual RL** policies, `.onnx` real-time inference export, **MLflow** experiment tracking (`mlops` Docker profile), and interactive `/training` Optimization & RL Studio. |
| **Phase 5 — Monte Carlo & Sim-to-Real CI** | **Planned** | Wave-motion deck prediction for `ASDS-01`, domain randomization (mass, $I_{\text{sp}}$, wind, sea state, sensor bias, engine-out), automated **100-seed Monte Carlo** dispersion reports (`CEP-50`, `CEP-95`, fuel margin, tip-over rate), and regression CI gates. |

---

## Future Development & Research Lines

Beyond the core 6-phase roadmap, the sandbox is structured to support modular research tracks following **MLOps best practices** (versioned YAML configs, deterministic seeds, Parquet flight logs, MLflow artifact lineage, and strict ONNX inference contracts):

- **Reinforcement Learning & Hybrid Control Benchmarks:** Head-to-head ablations comparing pure optimal control (`G-FOLD` SOCP), end-to-end model-free RL (`PPO` / `SAC` with domain randomization), and **Residual RL** (lightweight ONNX neural residuals correcting aerodynamic unmodeled drag, slosh, and wind shear around a convex nominal trajectory).
- **Vision-Only & GPS-Denied Recovery:** Training lightweight vision backbones (`ONNX` / TensorRT-ready) directly on synthetic OSMesa `belly_cam` frames corrupted by reentry plasma bloom, exhaust smoke, clouds, and ocean glint to achieve zero-GPS optical homing onto moving sea platforms.
- **Fault-Tolerant Recovery & Abort Autonomy:** Real-time fault detection & isolation (FDI) for mid-burn Merlin engine-out, jammed grid fins, or delayed leg lock, paired with autonomous divert targeting between `LZ-1`, `LZ-2`, and offshore `ASDS` zones.
- **Scalable MLOps Evaluation Pipelines:** Automated hyperparameter sweeps, multi-seed evaluation harnesses publishing Parquet telemetry & KPI tables (`landing_error_m`, `impact_vz_mps`, `propellant_remaining_kg`, `peak_g_load`, `crush_core_tripped`) to MLflow, and one-click replay inspection of failure edge cases directly in the web cockpit.

---

## Developer Quality Gates

All code changes are validated against strict static analysis, typing, and automated test suites:

```bash
make lint        # Ruff linter across services and tests
make typecheck   # Strict mypy across sim_core and api
make test        # Backend unit, MuJoCo/vision integration & contract pytest suite
make test-web    # Frontend Vitest unit tests + TypeScript checks
```
