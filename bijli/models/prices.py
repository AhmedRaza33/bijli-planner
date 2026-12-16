"""Price builder: the import price of each slot and the value of exports.

TOU homes pay the peak or off-peak rate by hour. Slab-billed homes pay one
rate for the whole month, set by their total units, so every hour costs the
same and only the total and the slab limits matter. Prices here are energy
charges only: adjustments and GST scale every hour alike, so they do not
change the schedule (assumption A7) and are added by the bill calculator.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from ..tariffs.bill import MonthlyUsage, slab_for
from ..tariffs.repository import TariffVersion, export_rate, peak_window
from .household import Household


@dataclass
class PriceSignal:
    import_price: np.ndarray  # Rs/kWh in each slot
    export_credit: float  # Rs/kWh for exported solar
    export_allowed: bool
    export_basis: str
    peak_fraction: np.ndarray  # share of each slot inside the TOU peak window
    peak_window: tuple[float, float]
    billing_class: str  # class that sets the price, after slab limits
    note: str


def hour_text(hour: float) -> str:
    h = int(hour) % 24
    m = int(round((hour - int(hour)) * 60))
    return f"{h:02d}:{m:02d}"


def peak_fraction(utility_group: str, month: int, slots: int = 24, slot_hours: float = 1.0) -> np.ndarray:
    start, end = peak_window(utility_group, month)
    frac = np.zeros(slots)
    for t in range(slots):
        a, b = t * slot_hours, (t + 1) * slot_hours
        frac[t] = max(0.0, min(b, end) - max(a, start)) / slot_hours
    return frac


def marginal_slab_rate(tariff: TariffVersion, billing_class: str, monthly_units: float) -> tuple[float, str]:
    """Rate of the slab a month of `monthly_units` falls in, and the class billed."""
    cls = billing_class
    if cls == "lifeline" and monthly_units > 100:
        cls = "unprotected"
    if cls == "protected" and monthly_units > tariff.protected_max_units:
        cls = "unprotected"
    if cls == "prepaid":
        return tariff.prepaid_rate, cls
    slab = slab_for(tariff.slab_classes[cls].slabs, max(monthly_units, 1))
    return slab.rate, cls


def build_prices(
    home: Household,
    tariff: TariffVersion,
    month: int,
    billing_class: str,
    habits: MonthlyUsage,
    slots: int = 24,
    slot_hours: float = 1.0,
) -> PriceSignal:
    """Prices for one day, given a month of current habits.

    Under legacy net metering the value of a unit depends on the month's
    balance, as the bill calculator nets it: exports cancel off-peak units
    first, then peak units, and any surplus earns the NAPPP rate. Once
    exports cancel every off-peak unit, all hours cost the same, so the
    prices go flat and the plan stops claiming savings it can't deliver.
    """
    group = home.utility_group
    frac = peak_fraction(group, month, slots, slot_hours)
    window = peak_window(group, month)
    window_text = f"{hour_text(window[0])}-{hour_text(window[1])}"
    has_solar = home.pv_kwp > 0
    export_allowed = has_solar and home.export_mode in ("net_billing", "net_metering")
    net_metering = export_allowed and home.export_mode == "net_metering"
    imported, exported = habits.import_kwh, habits.export_kwh if export_allowed else 0.0
    billed_units = max(imported - exported, 0.0) if net_metering else imported
    surplus_rate = export_rate("net_metering")["rate"]

    if billing_class == "tou":
        peak, off = tariff.tou_peak_rate, tariff.tou_offpeak_rate
        offpeak_import = imported - habits.peak_import_kwh
        if net_metering and exported > imported:
            price, credit = np.full(slots, surplus_rate), surplus_rate
            note = (
                f"You export more than you import, so every unit is worth the Rs {surplus_rate:.2f} surplus rate "
                "at any hour. Moving loads changes nothing."
            )
        elif net_metering and exported > offpeak_import:
            price, credit = np.full(slots, peak), peak
            note = (
                f"Your exports already cancel every off-peak unit, so each unit imported or exported is worth "
                f"the peak rate of Rs {peak:.2f} at any hour. Moving loads changes nothing."
            )
        else:
            price = off + frac * (peak - off)
            credit = off if net_metering else 0.0
            note = f"Time of use: Rs {peak:.2f} a unit in peak hours ({window_text}) and Rs {off:.2f} at other times."
        effective = "tou"
    else:
        rate, effective = marginal_slab_rate(tariff, billing_class, billed_units)
        if net_metering and exported >= imported:
            rate = surplus_rate
            note = f"You export more than you import, so every unit is worth the Rs {surplus_rate:.2f} surplus rate."
        else:
            note = (
                f"Rs {rate:.2f} a unit at every hour: the {effective} slab for about {billed_units:,.0f} units a month. "
                "Moving loads to other hours changes nothing unless solar covers them."
            )
        price, credit = np.full(slots, rate), rate if net_metering else 0.0

    if export_allowed and not net_metering:
        info = export_rate("net_billing")
        credit = info["rate"]
        basis = f"Net billing: exports earn Rs {credit:.2f} a unit ({info['basis']}, {info['period']})"
    elif net_metering:
        basis = f"Net metering: exports cancel imported units; worth about Rs {credit:.2f} each this month"
    else:
        credit = 0.0
        basis = "No export: surplus solar is wasted" if has_solar else "No solar"
    return PriceSignal(price, credit, export_allowed, basis, frac, window, effective, note)
