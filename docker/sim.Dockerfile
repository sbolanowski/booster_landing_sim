# syntax=docker/dockerfile:1.7
# Stage 1: Compile parallel C++20 6-DoF physics & aerodynamics shared library
FROM debian:bookworm-slim AS cpp-builder
RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
    --mount=type=cache,target=/var/lib/apt,sharing=locked \
    apt-get update && apt-get install -y --no-install-recommends g++
WORKDIR /src
COPY native/cpp_physics ./native/cpp_physics
RUN mkdir -p native/cpp_physics/build && \
    g++ -O3 -std=c++20 -fPIC -shared -pthread \
      -Inative/cpp_physics/include \
      native/cpp_physics/src/c_api.cpp \
      -o native/cpp_physics/build/libbooster_cpp_physics.so

# Stage 2: Multi-arch (linux/arm64 + linux/amd64) headless MuJoCo + OpenCV simulation service
FROM python:3.12-slim-bookworm

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PYTHONPATH=/app/services \
    UV_LINK_MODE=copy \
    UV_COMPILE_BYTECODE=1 \
    MUJOCO_GL=osmesa \
    OMP_NUM_THREADS=1 \
    OPENBLAS_NUM_THREADS=1 \
    MKL_NUM_THREADS=1 \
    NUMEXPR_NUM_THREADS=1 \
    OPENCV_NUM_THREADS=2 \
    LP_NUM_THREADS=2 \
    CONFIG_DIR=/app/configs \
    ARTIFACTS_DIR=/app/artifacts \
    MISSION_CONFIG=missions/phase0_testbench.yaml

COPY --from=ghcr.io/astral-sh/uv:0.6.14 /uv /usr/local/bin/uv

RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
    --mount=type=cache,target=/var/lib/apt,sharing=locked \
    apt-get update && apt-get install -y --no-install-recommends \
    curl \
    libgl1 \
    libglib2.0-0 \
    libosmesa6

WORKDIR /app

# Install Python dependencies in an isolated cached layer (only invalidates when pyproject.toml changes)
COPY pyproject.toml ./
RUN --mount=type=cache,target=/root/.cache/uv \
    python3 -c 'import tomllib; p=tomllib.load(open("pyproject.toml","rb"))["project"]; print("\n".join(p["dependencies"] + p["optional-dependencies"]["sim"]))' > /tmp/requirements-sim.txt && \
    uv pip install --system -r /tmp/requirements-sim.txt && \
    rm -f /tmp/requirements-sim.txt

RUN useradd --create-home --uid 1000 booster && \
    mkdir -p /app/artifacts/episodes /app/artifacts/generated /app/native/cpp_physics/build && \
    chown -R booster:booster /app

# Copy compiled C++20 shared library + Python source and configs
COPY --from=cpp-builder --chown=booster:booster /src/native/cpp_physics/build/libbooster_cpp_physics.so ./native/cpp_physics/build/libbooster_cpp_physics.so
COPY --chown=booster:booster services/sim_core ./services/sim_core
COPY --chown=booster:booster configs ./configs

USER booster

EXPOSE 8001

HEALTHCHECK --interval=5s --timeout=3s --start-period=10s --retries=8 \
    CMD curl -fsS http://127.0.0.1:8001/health || exit 1

CMD ["uvicorn", "sim_core.interfaces.server:app", "--host", "0.0.0.0", "--port", "8001", "--loop", "uvloop", "--http", "httptools"]
