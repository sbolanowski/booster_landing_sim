"""28V flight-computer & hydraulic TVC avionics electrical bus and propellant monitor."""

from __future__ import annotations

from sim_core.config.models import AvionicsBusConfig
from sim_core.domain.entities import AvionicsBusSample, PropulsionTelemetry


class AvionicsBusModel:
    """Computes 28V flight-bus voltage/current and LOX/RP-1 low-propellant alerts."""

    def __init__(self, bus_config: AvionicsBusConfig) -> None:
        """Initialize the 28V avionics bus model from `sensors.yaml`."""
        self._cfg = bus_config

    def evaluate(
        self,
        propulsion_armed: bool,
        propulsion: PropulsionTelemetry,
    ) -> AvionicsBusSample:
        """Compute instantaneous 28V bus voltage, TVC hydraulic draw, and propellant warnings."""
        pct = max(0.0, min(100.0, propulsion.propellant_pct))
        if not propulsion_armed:
            current_a = 0.0
            voltage_v = self._cfg.full_bus_voltage_v
        else:
            tvc_load = min(
                1.0,
                (abs(propulsion.tvc_pitch_deg) + abs(propulsion.tvc_yaw_deg)) / 7.0
                + 0.5 * propulsion.throttle,
            )
            current_a = self._cfg.idle_bus_current_a + tvc_load * (
                self._cfg.active_tvc_current_a - self._cfg.idle_bus_current_a
            )
            sag_v = self._cfg.load_voltage_sag_v * (current_a / self._cfg.active_tvc_current_a)
            voltage_v = max(self._cfg.min_bus_voltage_v, self._cfg.nominal_bus_voltage_v - sag_v)

        return AvionicsBusSample(
            bus_voltage_v=round(voltage_v, 2),
            bus_current_a=round(current_a, 2),
            propellant_pct=round(pct, 2),
            low_propellant_warning=pct <= self._cfg.low_propellant_warning_pct,
            critical_propellant=pct <= self._cfg.critical_propellant_pct,
        )
