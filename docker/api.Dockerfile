# syntax=docker/dockerfile:1.7
# Lightweight multi-arch FastAPI public gateway (zero MuJoCo / OpenGL dependencies)
FROM python:3.12-slim-bookworm

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PYTHONPATH=/app/services \
    UV_LINK_MODE=copy \
    UV_COMPILE_BYTECODE=1 \
    OMP_NUM_THREADS=1 \
    OPENBLAS_NUM_THREADS=1 \
    CONFIG_DIR=/app/configs \
    ARTIFACTS_DIR=/app/artifacts \
    MISSION_CONFIG=missions/phase0_testbench.yaml \
    SIM_MODE=live \
    SIM_CORE_URL=http://sim_core:8001

COPY --from=ghcr.io/astral-sh/uv:0.6.14 /uv /usr/local/bin/uv

RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
    --mount=type=cache,target=/var/lib/apt,sharing=locked \
    apt-get update && apt-get install -y --no-install-recommends curl

WORKDIR /app

# Install Python API dependencies in an isolated cached layer
COPY pyproject.toml ./
RUN --mount=type=cache,target=/root/.cache/uv \
    python3 -c 'import tomllib; p=tomllib.load(open("pyproject.toml","rb"))["project"]; print("\n".join(p["dependencies"] + p["optional-dependencies"]["api"]))' > /tmp/requirements-api.txt && \
    uv pip install --system -r /tmp/requirements-api.txt && \
    rm -f /tmp/requirements-api.txt

RUN useradd --create-home --uid 1000 booster && \
    mkdir -p /app/artifacts/episodes /app/artifacts/generated && \
    chown -R booster:booster /app

# Copy application code last for sub-second rebuilds
COPY --chown=booster:booster services/sim_core ./services/sim_core
COPY --chown=booster:booster services/api ./services/api
COPY --chown=booster:booster configs ./configs

USER booster

EXPOSE 8000

HEALTHCHECK --interval=5s --timeout=3s --start-period=6s --retries=6 \
    CMD curl -fsS http://127.0.0.1:8000/health || exit 1

CMD ["uvicorn", "api.main:app", "--host", "0.0.0.0", "--port", "8000", "--loop", "uvloop", "--http", "httptools"]
