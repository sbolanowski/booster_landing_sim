# booster_landing_sim

![Status: Phase 0 Complete](https://img.shields.io/badge/Status-Phase%200%20Complete-1F51FF?style=flat-square)
![MuJoCo](https://img.shields.io/badge/MuJoCo-3.2+%206--DOF-0ea5e9?style=flat-square)
![Python](https://img.shields.io/badge/Python-3.12+-3776ab?style=flat-square&logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-0.115+-009688?style=flat-square&logo=fastapi&logoColor=white)
![Next.js](https://img.shields.io/badge/Next.js-15-000000?style=flat-square&logo=nextdotjs&logoColor=white)
![Three.js](https://img.shields.io/badge/Three.js-Digital%20Twin-049ef4?style=flat-square&logo=threedotjs&logoColor=white)
![CVXPY](https://img.shields.io/badge/CVXPY-G--FOLD%20Convex%20GNC-8b5cf6?style=flat-square)
![PyTorch / ONNX](https://img.shields.io/badge/RL-Curriculum%20PPO%20%7C%20ONNX-ee4c2c?style=flat-square&logo=pytorch&logoColor=white)
![OpenCV](https://img.shields.io/badge/OpenCV-Multi--Scale%20Pad%20Vision-5c3ee8?style=flat-square&logo=opencv&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-arm64%20%7C%20amd64-2496ed?style=flat-square&logo=docker&logoColor=white)
![MLflow](https://img.shields.io/badge/MLflow-Experiment%20Studio-0194e2?style=flat-square&logo=mlflow&logoColor=white)

> [!IMPORTANT]
> **Project Status — Phase 0 Complete (Falcon 9 Booster Testbench, Dual-Cam SpaceX Cockpit & Replay)**
> `booster_landing_sim` (**BoosterLanding-Sim**) runs a full 6-DOF Falcon 9 Block 5 first-stage booster inside headless MuJoCo + OSMesa over circular concrete Landing Zone **`LZ-1`** with 2-axis gimbaled Merlin TVC, 4 actuated grid fins, 4 deployable landing legs, dual onboard cameras (`interstage_cam` + `belly_cam`), multi-scale 8-marker `LZ-1` vision, FastAPI WebSocket gateway (`:8200`), Next.js + Three.js Neon/Sapphire Blue cockpit (`:3200`), and zero-MuJoCo Parquet/JSONL replay. Complete technical specifications, 8 ADRs, and the 6-phase / 36-task engineering roadmap live under [`docs/`](./docs/README.md).

An OS-agnostic, reproducible **6-DOF autonomous orbital rocket booster atmospheric reentry, plasma aerothermodynamics, multi-scale computer-vision pad recognition, convex trajectory optimization (`G-FOLD`), and Reinforcement Learning (`PPO` / `SAC` / `Residual RL`)** simulation platform inspired by the **SpaceX Falcon 9 Block 5 first-stage booster**.

---

## Project Objective & Aerospace Physics Scope

`booster_landing_sim` is engineered to simulate, visualize, optimize, and benchmark autonomous reusable rocket recovery across its full physical flight envelope:

- **Full Falcon 9 First-Stage Flight Profile (`60 km, Mach 5.5+ -> Touchdown`):**
  1. **Hypersonic Entry & Supersonic Retropropulsion (`Entry Burn`):** High-altitude cold-gas **RCS** stabilization and retropropulsion deceleration against hypersonic oncoming flow to mitigate peak aerothermal heating and structural dynamic pressure (`Max-Q`).
  2. **Aerothermal Heating & Ionized Plasma Sheath Blackout:** 7-layer **1976 US Standard Atmosphere (`0–86 km`)**, compressible Mach- and AoA-dependent drag/lift ($C_A(M, \alpha), C_N(M, \alpha)$), **Sutton–Graves stagnation heat flux** ($\dot{q}_{\text{conv}} \propto \sqrt{\rho / R_n}\,v^3$), thermal-shield temperature integration, and shock-layer electron **plasma frequency** ($f_p$) triggering realistic **RF/GPS blackout**, camera bloom glare, and a glowing 3D bow-shock plasma sheath in the Digital Twin.
  3. **Transonic/Subsonic Grid-Fin Aerodynamic Guidance:** 4 actuated titanium **Grid Fins** steering retrograde lift and bleeding kinetic energy through transonic wave-drag rise and jet-stream wind shear / Dryden gusts toward the landing zone.
  4. **Deep-Throttle TVC Hoverslam ("Suicide Burn") & 4 Deployable Legs:** Variable propellant mass depletion ($\dot{m} = -T / (I_{\text{sp}}(P_a) g_0)$), dynamically shifting Center of Mass ($z_{\text{CoM}}$) and inertia tensor, **2-axis gimbaled Thrust Vector Control (TVC)** under true non-hoverable throttle constraints ($T_{\min} > m_{\text{dry}} g_0$), and 4 shock-absorbing deployable landing legs.
- **Two-Stage Multi-Scale Computer Vision Pad Recognition:**
  - Dual onboard cameras: **`interstage_cam`** (iconic SpaceX downlink view along the fuselage & grid fins) and **`belly_cam`** (downward landing sensor).
  - Seamless visual handoff from **Stage-1 Macro Concentric-Ring / ONNX CNN Pad Detection** (`3,500 m -> 150 m` through atmospheric haze & plume glare) to **Stage-2 Nested Multi-Scale Fiducial `solvePnP` 6-DOF Pose Estimation** (`400 m -> 0 m`), fused inside an **Error-State EKF** that survives GPS plasma blackout.
- **Convex Optimal Control vs. Curriculum & Residual Reinforcement Learning:**
  - Head-to-head benchmarking of **`cvxpy` G-FOLD Convex Powered-Descent Guidance**, **4-Stage Curriculum RL (`PPO` / `SAC`)**, and **Hybrid Convex + Residual ONNX RL** across terrestrial pad **`LZ-1`** and a wave-driven 6-DOF ocean **Autonomous Spaceport Drone Ship (`ASDS`)**, tracked in **MLflow** and the Next.js **`/training` Optimization & RL Studio**.

---

## Proposed 6-Phase Roadmap (36 Atomic Tasks)

```mermaid
flowchart TB
    subgraph row1["Foundation, Reentry Physics & Convex GNC"]
        direction LR
        P0["Phase 0: Booster Testbench, SpaceX Cockpit & Replay"] --> P1["Phase 1: 0-86km ISA, Mach Drag, Mass Depletion & Plasma"] --> P2["Phase 2: Reentry FSM, Convex G-FOLD & Hoverslam"]
    end

    subgraph row2["Blackout Vision, Curriculum RL & Ocean Drone Ship"]
        direction RL
        P3["Phase 3: ES-EKF, Plasma Blackout & Multi-Scale Pad Vision"] --> P4["Phase 4: 4-Stage Curriculum RL, Residual ONNX & MLflow Studio"] --> P5["Phase 5: Ocean ASDS 6-DOF Waves & 100-Seed Monte Carlo"]
    end

    row1 --> row2
    row2 -.->|"Monte Carlo Dispersion & Sim-to-Real Feedback"| row1

    classDef ready fill:#0F52BA,stroke:#1F51FF,stroke-width:2px,color:#ffffff
    classDef todo fill:#111827,stroke:#4b5563,stroke-width:1.5px,color:#d1d5db
    classDef group fill:#090d14,stroke:#334155,stroke-width:1px,color:#94a3b8

    class P0 ready
    class P1,P2,P3,P4,P5 todo
    class row1,row2 group
```

---

## Engineering Documentation & Milestones

All architectural guides, mathematical physics specifications, ADRs, and atomic task breakdowns live in [`docs/`](./docs/README.md):

- **[Expanded Technical Specification](./docs/technical-specification.md)**
- **Context & Conventions:** [Project Context](./docs/context/project-context.md) · [Aerospace Glossary & Coordinate Frames](./docs/context/glossary.md)
- **Architecture & Contracts:** [Clean Architecture & Reuse Matrix](./docs/architecture/clean-architecture.md) · [Observability, WebSocket Contracts & Parquet Replay](./docs/architecture/observability-and-contracts.md)
- **Architecture Decision Records ([ADR Index](./docs/adr/README.md)):**
  - [ADR-0001](./docs/adr/0001-clean-architecture-and-ports.md): Clean Architecture Layering & Aerospace Protocol Ports
  - [ADR-0002](./docs/adr/0002-cross-platform-docker-and-osmesa.md): Multi-Arch Docker (`arm64`/`amd64`), Ports `8200`/`3200` & Headless OSMesa
  - [ADR-0003](./docs/adr/0003-configuration-driven-zero-magic-numbers.md): Configuration-Driven Aerospace Constants & Zero Magic Numbers
  - [ADR-0004](./docs/adr/0004-decoupled-sim-core-and-api-gateway.md): Decoupled `200 Hz` `sim_core` Runtime & Zero-MuJoCo `api` Gateway
  - [ADR-0005](./docs/adr/0005-episode-replay-format-parquet-jsonl.md): Flight Data Recorder Bundle (`Parquet` + `JSONL` + `Summary JSON`)
  - [ADR-0006](./docs/adr/0006-multi-regime-aerothermodynamics-and-plasma-blackout.md): ISA/Mach Aerodynamics, Sutton–Graves Heating & Plasma RF/GPS Blackout
  - [ADR-0007](./docs/adr/0007-variable-mass-tvc-gridfins-and-hoverslam-in-mujoco.md): Variable-Mass Depletion, Deep-Throttle Hoverslam & Articulated TVC/Fins/Legs
  - [ADR-0008](./docs/adr/0008-multiscale-pad-vision-and-convex-vs-curriculum-rl.md): Multi-Scale Visual Pad Recognition & Convex G-FOLD vs. Curriculum/Residual RL
- **Milestone Plans ([36 Tasks Overview](./docs/milestones/roadmap.md)):**
  - [x] **[Phase 0 — Foundation, Booster Testbench, Dual-Cam SpaceX Cockpit & Replay](./docs/milestones/phase-0-foundation.md)** *(6/6 tasks complete)*
  - [ ] **[Phase 1 — Multi-Regime Atmosphere, Compressible Drag, Aerothermal Heating & Plasma Sheath](./docs/milestones/phase-1-aerothermodynamics-plasma.md)** *(6 tasks)*
  - [ ] **[Phase 2 — Aerospace GNC, Convex Trajectory Optimization (G-FOLD) & Hoverslam Autopilot](./docs/milestones/phase-2-gnc-convex-hoverslam.md)** *(6 tasks)*
  - [ ] **[Phase 3 — Error-State EKF, Plasma RF/GPS Blackout & Multi-Scale Visual Pad Recognition](./docs/milestones/phase-3-vision-ekf-blackout.md)** *(6 tasks)*
  - [ ] **[Phase 4 — Curriculum Reinforcement Learning, Residual RL, MLflow & `/training` Studio](./docs/milestones/phase-4-curriculum-rl-mlops-studio.md)** *(6 tasks)*
  - [ ] **[Phase 5 — Autonomous Drone Ship (ASDS) 6-DOF Sea Waves, Monte Carlo Dispersion & CI](./docs/milestones/phase-5-asds-barge-sim2real.md)** *(6 tasks)*

---

## Port Isolation & Developer Commands

Defaults are isolated on **`API_PORT=8200`** and **`WEB_PORT=3200`** so `booster_landing_sim` can run concurrently alongside `orchard_uav_sim` (`8100`/`3100`):

```bash
cp .env.example .env

# Full live stack (MuJoCo sim_core + FastAPI gateway :8200 + Next.js cockpit :3200)
docker compose --profile phase0 up --build

# Zero-MuJoCo flight recorder replay mode (:8200 + :3200)
docker compose --profile replay up --build

# Quality gates
make lint          # Ruff check across services and tests
make typecheck     # Strict mypy across sim_core and api
make test          # Unit, MuJoCo/vision integration, and Pydantic <-> TS contract tests
make test-web      # Frontend Vitest suite
```
