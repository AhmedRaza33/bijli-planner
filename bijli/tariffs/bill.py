"""Monthly bill calculator.

Energy charges come from the tariff version. Adjustments, taxes and export
credit are separate lines, so the app can show energy charges apart from the
final payable amount. Every bill is an estimate.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field, replace
from datetime import date

from .repository import Slab, SlabClass, TariffVersion, bill_components, export_rate

BILLED_CLASSES = ("lifeline", "protected", "unprotected", "tou", "prepaid")


@dataclass
class MonthlyUsage:
    """Energy that crossed the meter in one month."""

    year: int
    month: int
    import_kwh: float
    export_kwh: float = 0.0
    peak_import_kwh: float = 0.0  # TOU homes: the part of import_kwh in peak hours
    peak_export_kwh: float = 0.0
    max_demand_kw: float = 0.0  # estimated MDI, used for the TOU fixed charge


@dataclass
class BillSettings:
    utility_group: str  # "XWDISCO" or "KE"
    consumer_class: str  # one of BILLED_CLASSES
    sanctioned_load_kw: float
    phase: int = 1
    export_mode: str = "none"  # net_billing, net_metering or none
    filer: bool = True
    fca_rs_per_kwh: float | None = None  # None means not known yet
    electricity_duty_pct: float | None = None  # None means the utility default
    ptv_fee_rs: float = 0.0


@dataclass
class BillLine:
    group: str  # energy, fixed, adjustment, tax or credit
    label: str
    amount: float
    note: str = ""


@dataclass
class Bill:
    tariff_id: str
    consumer_class: str  # class actually billed; protected homes over 200 units become unprotected
    billed_units: int
    peak_units: int
    offpeak_units: int
    energy_charges: float
    fixed_charges: float
    adjustments: float
    taxes: float
    payable: float
    export_credit: float
    lines: list[BillLine]
    warnings: list[str] = field(default_factory=list)
    is_estimate: bool = True

    @property
    def net_cost(self) -> float:
        """Payable minus export credit: the figure used to compare plans."""
        return self.payable - self.export_credit


def whole_units(kwh: float) -> int:
    """Bills count whole units; halves round up."""
    return int(math.floor(kwh + 0.5))


def slab_for(slabs: tuple[Slab, ...], units: float) -> Slab:
    """The slab a month of `units` falls in."""
    for slab in slabs:
        if slab.max_units is None or units <= slab.max_units:
            return slab
    return slabs[-1]


def slab_energy_charge(slab_class: SlabClass, units: int) -> tuple[float, Slab, list[tuple[int, float]]]:
    """Energy charge for a month of `units`, the slab it falls in, and its parts.

    With the previous-slab benefit (protected consumers), units up to the
    previous slab's limit are charged at that slab's rate. Without it, every
    unit is charged at the rate of the slab the month falls in, so crossing a
    boundary raises the price of the whole month.
    """
    slabs = slab_class.slabs
    slab = slab_for(slabs, units)
    index = slabs.index(slab)
    if slab_class.previous_slab_benefit and index > 0:
        previous = slabs[index - 1]
        first = int(min(units, previous.max_units))
        parts = [(first, previous.rate), (units - first, slab.rate)]
    else:
        parts = [(units, slab.rate)]
    return sum(u * rate for u, rate in parts), slab, parts


def resolve_consumer_class(
    sanctioned_kw: float, chosen: str, recent_units: list[int], tariff: TariffVersion
) -> tuple[str, str]:
    """The class a home is billed in, and why.

    Homes with a sanctioned load of 5 kW or more are on TOU meters. Otherwise a
    home is protected if it used 200 units or less in each of the last 6 months
    (assumption A2: commonly applied, not restated in the SRO).
    """
    if sanctioned_kw >= tariff.tou_min_sanctioned_kw:
        return "tou", f"Sanctioned load of {tariff.tou_min_sanctioned_kw:g} kW or more, so billed on a time-of-use meter."
    if chosen != "auto":
        return chosen, "Chosen in the settings."
    months, limit = tariff.protected_months, tariff.protected_max_units
    recent = [int(u) for u in recent_units][-months:]
    if not recent:
        return "unprotected", "No bill history entered, so treated as unprotected."
    if len(recent) < months:
        return "unprotected", f"Fewer than {months} months of bills entered, so treated as unprotected."
    if max(recent) <= limit:
        return "protected", f"{limit:g} units or less in each of the last {months} months (assumed rule)."
    return "unprotected", f"Above {limit:g} units in at least one of the last {months} months."


def compute_bill(usage: MonthlyUsage, settings: BillSettings, tariff: TariffVersion) -> Bill:
    """Estimate one month's bill, line by line."""
    cls = settings.consumer_class
    if cls not in BILLED_CLASSES:
        raise ValueError(f"Unknown consumer class: {cls}")
    warnings: list[str] = []
    lines: list[BillLine] = []

    # 1. Units on the bill. Under legacy net metering, exports offset imports;
    #    they are mostly off-peak, so they offset off-peak units first.
    imported, exported = usage.import_kwh, usage.export_kwh
    peak_import = min(usage.peak_import_kwh, imported)
    offpeak_import = imported - peak_import
    surplus = 0.0
    if settings.export_mode == "net_metering":
        offpeak_billed = max(0.0, offpeak_import - exported)
        peak_billed = max(0.0, peak_import - max(0.0, exported - offpeak_import))
        surplus = max(0.0, exported - imported)
    else:
        offpeak_billed, peak_billed = offpeak_import, peak_import
    if cls == "tou":
        peak_units, offpeak_units = whole_units(peak_billed), whole_units(offpeak_billed)
        units = peak_units + offpeak_units
    else:
        units = whole_units(peak_billed + offpeak_billed)
        peak_units, offpeak_units = 0, units

    # 2. Classes that only cover part of the range.
    if cls == "lifeline" and units > 100:
        warnings.append("Lifeline rates stop at 100 units, so this month is billed at unprotected rates.")
        cls = "unprotected"
    if cls == "protected" and units > tariff.protected_max_units:
        warnings.append(
            f"Over {tariff.protected_max_units:g} units: billed at unprotected rates, and protected status "
            f"may be lost for the next {tariff.protected_months} months (assumed rule)."
        )
        cls = "unprotected"

    # 3. Energy and fixed charges.
    if cls in tariff.slab_classes:
        energy, slab, parts = slab_energy_charge(tariff.slab_classes[cls], units)
        for part_units, rate in parts:
            if part_units > 0:
                lines.append(BillLine("energy", f"Energy: {part_units:,} units at Rs {rate:.2f}", part_units * rate))
        if units == 0:
            lines.append(BillLine("energy", "Energy: 0 units", 0.0))
        fixed_rate, fixed_kw = slab.fixed_per_kw, settings.sanctioned_load_kw
        fixed_note = f"Rs {fixed_rate:,.0f} per kW on {fixed_kw:g} kW of sanctioned load"
    elif cls == "tou":
        peak_charge = peak_units * tariff.tou_peak_rate
        offpeak_charge = offpeak_units * tariff.tou_offpeak_rate
        energy = peak_charge + offpeak_charge
        lines.append(BillLine("energy", f"Energy, peak: {peak_units:,} units at Rs {tariff.tou_peak_rate:.2f}", peak_charge))
        lines.append(
            BillLine("energy", f"Energy, off-peak: {offpeak_units:,} units at Rs {tariff.tou_offpeak_rate:.2f}", offpeak_charge)
        )
        fixed_rate = tariff.tou_fixed_per_kw
        fixed_kw = max(0.5 * settings.sanctioned_load_kw, usage.max_demand_kw)
        fixed_note = (
            f"Rs {fixed_rate:,.0f} per kW on {fixed_kw:.2f} kW, the larger of half the sanctioned load "
            "and the estimated maximum demand"
        )
    else:  # prepaid
        energy = units * tariff.prepaid_rate
        lines.append(BillLine("energy", f"Energy: {units:,} units at Rs {tariff.prepaid_rate:.2f}", energy))
        fixed_rate, fixed_kw = tariff.prepaid_fixed_per_kw, settings.sanctioned_load_kw
        fixed_note = f"Rs {fixed_rate:,.0f} per kW on {fixed_kw:g} kW of sanctioned load"
    fixed = fixed_rate * fixed_kw
    if fixed > 0:
        lines.append(BillLine("fixed", "Fixed charges", fixed, fixed_note))
    else:
        minimum = tariff.minimum_charge_3ph if settings.phase == 3 else tariff.minimum_charge_1ph
        if energy < minimum:
            lines.append(
                BillLine("energy", "Minimum charge top-up", minimum - energy, f"Minimum charge Rs {minimum:g} where no fixed charge applies")
            )
            energy = minimum

    # 4. Adjustments, charged per unit.
    components = {c["code"]: c for c in bill_components()}
    adjustments = 0.0
    billing_month = f"{usage.year}-{usage.month:02d}"
    # One quarterly adjustment per quarter, each on its own three billing months.
    qtas = [c for c in bill_components() if c["code"].startswith("QTA") and billing_month in c["billing_months"]]
    for qta in qtas:
        if cls in qta["excluded_classes"]:
            continue
        amount = units * qta["value"]
        adjustments += amount
        lines.append(BillLine("adjustment", f"Quarterly adjustment: Rs {qta['value']:.4f} per unit", amount, qta["source_ref"]))
    fca = components["FCA"]
    if settings.fca_rs_per_kwh is None:
        warnings.append("Fuel charges adjustment not included: NEPRA sets it after each month. Enter it when it is known.")
    elif cls not in fca["excluded_classes"]:
        amount = units * settings.fca_rs_per_kwh
        adjustments += amount
        lines.append(
            BillLine("adjustment", f"Fuel charges adjustment: Rs {settings.fca_rs_per_kwh:.4f} per unit", amount, "Entered by the user")
        )

    # 5. Taxes.
    duty_pct = settings.electricity_duty_pct
    if duty_pct is None:
        duty_pct = components["ED"]["value_by_group"].get(settings.utility_group, 0.0)
        if duty_pct == 0:
            warnings.append("Electricity duty not included for this utility; set it if your bill shows it.")
    duty = energy * duty_pct / 100
    if duty:
        lines.append(BillLine("tax", f"Electricity duty at {duty_pct:g}% of energy charges", duty))
    gst_pct = components["GST"]["value"]
    gst = (energy + fixed + adjustments) * gst_pct / 100
    lines.append(BillLine("tax", f"GST at {gst_pct:g}%", gst, components["GST"]["note"]))
    ptv = settings.ptv_fee_rs
    if ptv:
        lines.append(BillLine("tax", "PTV fee", ptv, "Entered by the user"))
    subtotal = energy + fixed + adjustments + duty + gst + ptv
    income_tax = 0.0
    itax = components["ITAX"]
    if not settings.filer and subtotal >= itax["threshold"]:
        income_tax = subtotal * itax["value"] / 100
        lines.append(BillLine("tax", f"Advance income tax at {itax['value']:g}%", income_tax, itax["note"]))
    payable = subtotal + income_tax

    # 6. Export credit, kept apart from the payable amount.
    credit = 0.0
    if settings.export_mode == "net_billing" and exported > 0:
        rate = export_rate("net_billing")
        credit = exported * rate["rate"]
        lines.append(
            BillLine(
                "credit",
                f"Export credit: {exported:,.0f} units at Rs {rate['rate']:.2f} ({rate['basis']})",
                -credit,
                "Adjusted in later bills or paid quarterly",
            )
        )
    elif settings.export_mode == "net_metering" and surplus > 0:
        rate = export_rate("net_metering")
        credit = surplus * rate["rate"]
        lines.append(
            BillLine("credit", f"Surplus exports: {surplus:,.0f} units at Rs {rate['rate']:.2f} ({rate['basis']})", -credit, rate["note"])
        )

    if tariff.review_after and date(usage.year, usage.month, 1) > tariff.review_after:
        warnings.append(
            f"{tariff.source_ref} may be out of date for this month: a new calendar-year tariff is expected. "
            "Check NEPRA before relying on this estimate."
        )
    return Bill(
        tariff_id=tariff.id,
        consumer_class=cls,
        billed_units=units,
        peak_units=peak_units,
        offpeak_units=offpeak_units,
        energy_charges=energy,
        fixed_charges=fixed,
        adjustments=adjustments,
        taxes=duty + gst + ptv + income_tax,
        payable=payable,
        export_credit=credit,
        lines=lines,
        warnings=warnings,
    )


def slab_cliff(usage: MonthlyUsage, settings: BillSettings, tariff: TariffVersion, max_gap: int = 50) -> dict | None:
    """How much the bill drops if the month ends at the slab limit just below it.

    Slab-billed homes pay one rate on every unit, so a few units over a limit
    can cost far more than the units themselves. Returns None for homes that
    are not slab-billed or are more than max_gap units above a limit.
    """
    if settings.consumer_class not in ("lifeline", "protected", "unprotected"):
        return None
    bill = compute_bill(usage, settings, tariff)
    units = bill.billed_units
    limits: set[int] = set()
    for cls in {settings.consumer_class, bill.consumer_class}:
        limits.update(int(s.max_units) for s in tariff.slab_classes[cls].slabs if s.max_units is not None)
    below = [limit for limit in limits if limit < units]
    if not below:
        return None
    limit = max(below)
    gap = units - limit
    if gap > max_gap:
        return None
    offset = usage.export_kwh if settings.export_mode == "net_metering" else 0.0
    lower_bill = compute_bill(replace(usage, import_kwh=limit + offset, peak_import_kwh=0.0), settings, tariff)
    saving = bill.payable - lower_bill.payable
    return {
        "units": units,
        "limit": limit,
        "units_over": gap,
        "saving_rs": saving,
        "message": (
            f"This month is {gap} units above the {limit}-unit slab limit. "
            f"Using {gap} fewer units would cut the bill by about Rs {saving:,.0f}."
        ),
    }
