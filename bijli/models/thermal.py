"""AC pre-cooling: a one-node room model calibrated to the household's usual AC use.

theta_t = theta_(t-1) + (dt / tau) (outdoor_t - theta_(t-1)) - kappa a_t dt

tau (the room's time constant) is assumption T1: 4 hours for a brick room
with its furniture. kappa is set so that the usual AC pattern holds the
usual setting on average during its hours: kappa = (mean outdoor - setting)
/ (tau x mean AC power). Simulating the usual pattern then gives the
room's usual temperature hour by hour, and the plan must never be warmer
than that in the hours the AC is usually on. Cooling earlier (pre-cooling)
is allowed, down to the household's lowest setting, so the AC can run less
in costly hours; it costs extra energy because a cooled room warms back up.
Savings are therefore only from timing, never from making the room warmer.
"""

from __future__ import annotations

import numpy as np

from ..optimize.problem import ThermalLoad
from ..optimize.simulate import simulate_room
from .household import Household
from .load import LoadModel
from .solar import outdoor_c

TAU_HOURS = 4.0  # assumption T1
MIN_GAP_C = 1.5  # milder than this, the month needs little cooling and the AC stays as usual
INVERTER_HEADROOM = 1.3  # assumption T2: an inverter AC can draw about 30% above its average running power


def headroom(type_id: str | None, name: str) -> float:
    """How far above its usual running power an AC can go: inverter compressors modulate, fixed-speed ones can't."""
    text = f"{type_id or ''} {name}".lower()
    return 1.0 if ("non_inverter" in text or "non-inverter" in text) else INVERTER_HEADROOM if "inverter" in text else 1.0


def ac_thermal_loads(
    home: Household, load: LoadModel, month: int, slot_hours: float, can_run: dict[str, np.ndarray]
) -> tuple[list[ThermalLoad], list[str]]:
    """Thermal models for ACs marked for pre-cooling, and notes on any left as usual."""
    temps = outdoor_c(home.city, month, slot_hours)
    loads, notes = [], []
    for a in home.appliances:
        if not (a.precool and a.role == "comfort" and a.key in load.fixed_by_appliance):
            continue
        habit = load.fixed_by_appliance[a.key]
        running = habit > 1e-9
        if not running.any():
            continue
        gap = float(temps[running].mean() - home.ac_set_c)
        if gap < MIN_GAP_C:
            notes.append(f"{a.name}: {month_name(month)} is mild in {home.city}, so it stays at its usual hours.")
            continue
        power = float(habit[running].mean())
        kappa = gap / (TAU_HOURS * power)
        max_kw = float(habit.max()) * headroom(a.type_id, a.name)
        ok = can_run.get(a.key, np.ones(len(habit), dtype=bool))
        usual = np.where(ok, habit, 0.0)
        draft = ThermalLoad(a.key, a.name, max_kw, temps, TAU_HOURS, kappa, np.full(len(habit), np.inf), home.ac_min_c, habit, a.on_backup)
        theta = simulate_room(draft, usual, slot_hours)
        comfort = np.where(running, theta[1:], np.inf)
        loads.append(
            ThermalLoad(
                key=a.key,
                name=a.name,
                max_kw=max_kw,
                outdoor_c=temps,
                tau_hours=TAU_HOURS,
                kappa_c_per_kwh=kappa,
                comfort_max_c=comfort,
                min_c=float(min(home.ac_min_c, theta.min() - 0.1)),
                habit_kw=habit,
                on_backup=a.on_backup,
            )
        )
    return loads, notes


def month_name(month: int) -> str:
    import calendar

    return calendar.month_name[month]
