"""Battery defaults from the design doc, and the optimizer's view of a household's backup.

Chemistry defaults (Victron Energy, 2015; the doc's "App default" row):
  lead-acid: 80% round trip, 50% usable, 400 cycles
  lithium (LiFePO4): 95% round trip, 80% usable, 3,000 cycles
Inverter, battery to household AC: 88% for a UPS, 93% for a hybrid
(Voltronic and Solwalle datasheets). Charging is taken to be as efficient
as discharging, so each direction gets inverter x sqrt(round trip), and the
AC round trip is 0.88 x 0.80 x 0.88 = 62% for a lead-acid UPS and
0.93 x 0.95 x 0.93 = 82% for a lithium hybrid, as in the doc.

Charge and discharge power default to a share of capacity (assumption B2:
lead-acid charges at 0.15 C and discharges at 0.5 C, lithium 0.5 C and 1 C);
the user should enter their inverter's limits.
"""

from __future__ import annotations

import math

from ..optimize.problem import BatterySpec
from .household import StorageSystem

CHEMISTRY = {
    "lead_acid": {"label": "Lead-acid", "round_trip": 0.80, "usable": 0.50, "cycles": 400, "charge_c": 0.15, "discharge_c": 0.5},
    "lithium": {"label": "Lithium (LiFePO4)", "round_trip": 0.95, "usable": 0.80, "cycles": 3000, "charge_c": 0.5, "discharge_c": 1.0},
}
INVERTER_EFF = {"ups": 0.88, "hybrid": 0.93}
SETUP_LABELS = {"ups": "UPS", "hybrid": "Hybrid solar inverter"}


def resolved(storage: StorageSystem) -> dict:
    """Every battery value, with defaults filled in and marked."""
    chem = CHEMISTRY[storage.chemistry]

    def pick(value, default):
        return (default, True) if value is None else (value, False)

    usable, d_usable = pick(storage.usable_fraction, chem["usable"])
    rt, d_rt = pick(storage.round_trip_eff, chem["round_trip"])
    inv, d_inv = pick(storage.inverter_eff, INVERTER_EFF[storage.setup])
    cycles, d_cycles = pick(storage.cycle_life, chem["cycles"])
    charge, d_charge = pick(storage.max_charge_kw, round(chem["charge_c"] * storage.capacity_kwh, 2))
    discharge, d_discharge = pick(storage.max_discharge_kw, round(chem["discharge_c"] * storage.capacity_kwh, 2))
    usable_kwh = storage.capacity_kwh * usable
    wear = storage.price_rs / (cycles * usable_kwh) if storage.price_rs and usable_kwh > 0 else 0.0
    eta = inv * math.sqrt(rt)
    return {
        "usable_fraction": usable,
        "round_trip_eff": rt,
        "inverter_eff": inv,
        "cycle_life": cycles,
        "max_charge_kw": charge,
        "max_discharge_kw": discharge,
        "usable_kwh": usable_kwh,
        "charge_eff": eta,
        "discharge_eff": eta,
        "ac_round_trip": eta * eta,
        "wear_rs_per_kwh": wear,
        "price_known": bool(storage.price_rs),
        "defaults_used": [
            name
            for name, used in (
                ("usable share", d_usable),
                ("round-trip efficiency", d_rt),
                ("inverter efficiency", d_inv),
                ("cycle life", d_cycles),
                ("charge power", d_charge),
                ("discharge power", d_discharge),
            )
            if used
        ],
    }


def battery_spec(storage: StorageSystem | None) -> BatterySpec | None:
    if storage is None or storage.capacity_kwh <= 0:
        return None
    r = resolved(storage)
    return BatterySpec(
        capacity_kwh=storage.capacity_kwh,
        usable_fraction=r["usable_fraction"],
        charge_eff=r["charge_eff"],
        discharge_eff=r["discharge_eff"],
        max_charge_kw=r["max_charge_kw"],
        max_discharge_kw=r["max_discharge_kw"],
        wear_rs_per_kwh=r["wear_rs_per_kwh"],
        mode=storage.setup,
        grid_charging=storage.grid_charging_allowed,
        reserve_kwh=min(storage.reserve_kwh, r["usable_kwh"]),
    )
