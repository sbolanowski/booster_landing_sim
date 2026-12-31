.PHONY: help lint typecheck test test-unit test-web build-cpp dev-native dev-native-backend up-phase0 up-replay down logs

UNAME_S := $(shell uname -s)
ifeq ($(UNAME_S),Darwin)
  CPP_EXT := dylib
  CPP_SHARED_FLAG := -dynamiclib
  NATIVE_MUJOCO_GL := glfw
else
  CPP_EXT := so
  CPP_SHARED_FLAG := -shared
  NATIVE_MUJOCO_GL := osmesa
endif
CPP_LIB := native/cpp_physics/build/libbooster_cpp_physics.$(CPP_EXT)

help:
	@echo "booster_landing_sim targets:"
	@echo "  make build-cpp          Compile parallel C++20 6-DoF physics & aerodynamics core"
	@echo "  make dev-native         Run native Apple Silicon/host stack (sim_core + api + web, zero Docker VM)"
	@echo "  make dev-native-backend Run native host sim_core (:8001) + api (:8200) only"
	@echo "  make lint               Run ruff linter and format check"
	@echo "  make typecheck          Run mypy static type check"
	@echo "  make test               Run all pytest suites"
	@echo "  make test-unit          Run fast unit tests only"
	@echo "  make test-web           Run frontend Vitest unit test suite"
	@echo "  make up-phase0          Build and start Phase 0 Docker stack (sim_core + api + web)"
	@echo "  make up-replay          Start zero-MuJoCo replay Docker stack (api + web)"
	@echo "  make down               Stop all compose services"
	@echo "  make logs               Follow Phase 0 container logs"

build-cpp:
	@mkdir -p native/cpp_physics/build
	$(or $(CXX),c++) -O3 -std=c++20 -fPIC $(CPP_SHARED_FLAG) -pthread \
		-Inative/cpp_physics/include \
		native/cpp_physics/src/c_api.cpp \
		-o $(CPP_LIB)
	@echo "Built C++20 parallel physics engine -> $(CPP_LIB)"

dev-native-backend: build-cpp
	@echo "Starting native sim_core (MUJOCO_GL=$(NATIVE_MUJOCO_GL), :8001) + api (:8200) — Ctrl+C to stop"
	@trap 'kill 0' INT TERM EXIT; \
		PYTHONPATH=services MUJOCO_GL=$(NATIVE_MUJOCO_GL) \
		OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1 MKL_NUM_THREADS=1 \
		CONFIG_DIR=$(CURDIR)/configs ARTIFACTS_DIR=$(CURDIR)/artifacts \
		.venv/bin/uvicorn sim_core.interfaces.server:app --host 127.0.0.1 --port 8001 --loop uvloop --http httptools & \
		sleep 1.5; \
		PYTHONPATH=services SIM_MODE=live SIM_CORE_URL=http://127.0.0.1:8001 \
		CONFIG_DIR=$(CURDIR)/configs ARTIFACTS_DIR=$(CURDIR)/artifacts \
		.venv/bin/uvicorn api.main:app --host 127.0.0.1 --port 8200 --loop uvloop --http httptools & \
		wait

dev-native: build-cpp
	@echo "Starting full native stack (sim_core :8001 GPU + api :8200 + web :3200, zero Docker VM) — Ctrl+C to stop"
	@trap 'kill 0' INT TERM EXIT; \
		PYTHONPATH=services MUJOCO_GL=$(NATIVE_MUJOCO_GL) \
		OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1 MKL_NUM_THREADS=1 \
		CONFIG_DIR=$(CURDIR)/configs ARTIFACTS_DIR=$(CURDIR)/artifacts \
		.venv/bin/uvicorn sim_core.interfaces.server:app --host 127.0.0.1 --port 8001 --loop uvloop --http httptools & \
		sleep 1.5; \
		PYTHONPATH=services SIM_MODE=live SIM_CORE_URL=http://127.0.0.1:8001 \
		CONFIG_DIR=$(CURDIR)/configs ARTIFACTS_DIR=$(CURDIR)/artifacts \
		.venv/bin/uvicorn api.main:app --host 127.0.0.1 --port 8200 --loop uvloop --http httptools & \
		(cd services/web && NEXT_PUBLIC_API_URL=http://localhost:8200 NEXT_PUBLIC_WS_URL=ws://localhost:8200 PORT=3200 npm run dev -- -p 3200) & \
		wait

lint:
	uv run ruff check services tests

typecheck:
	uv run mypy services/sim_core services/api

test-unit:
	uv run pytest tests/unit

test:
	uv run pytest

test-web:
	cd services/web && npm test

up-phase0:
	docker compose --profile phase0 up --build -d

up-replay:
	docker compose --profile replay up --build -d

down:
	docker compose --profile phase0 --profile replay down

logs:
	docker compose --profile phase0 logs -f
