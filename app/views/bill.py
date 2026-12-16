"""Screen 7: the month's bill, line by line, and a quick bill check from units."""

from __future__ import annotations

import pandas as pd
import streamlit as st

from app import state
from bijli.planner import bill_settings
from bijli.tariffs.bill import MonthlyUsage, compute_bill, resolve_consumer_class, slab_cliff
from bijli.tariffs.repository import tariff_for


def _summary(bill) -> list[str]:
    units = f"{bill.billed_units:,}"
    if bill.consumer_class == "tou":
        units += f" ({bill.peak_units:,} peak)"
    amounts = [bill.energy_charges, bill.fixed_charges, bill.adjustments, bill.taxes, bill.payable, -bill.export_credit, bill.net_cost]
    return [units] + [state.rs(a) for a in amounts]


ROWS = [
    "Units billed",
    "Energy charges",
    "Fixed charges",
    "Adjustments",
    "Taxes",
    "Payable (estimate)",
    "Export credit",
    "Net after export credit",
]


def _show_lines(bill) -> None:
    """The bill's lines in full, every row visible."""
    table = pd.DataFrame([{"Line": line.label, "Rs": round(line.amount, 2), "Note": line.note} for line in bill.lines])
    st.dataframe(
        table,
        hide_index=True,
        height=35 * (len(table) + 1) + 3,
        column_config={"Rs": st.column_config.NumberColumn(format="%.2f"), "Note": st.column_config.TextColumn(width="large")},
    )


def render() -> None:
    home = state.home()
    st.title("Bill")
    st.caption(home.name)
    year, month = state.month_picker()
    plan = state.current_plan("typical")

    st.markdown(f"**Estimated bill for {state.period_label((year, month))}**, from a month of typical days")
    table = pd.DataFrame({"": ROWS, "Current habits": _summary(plan.bill_baseline), "With the plan": _summary(plan.bill_plan)})
    st.dataframe(table, hide_index=True)
    st.caption(
        f"Energy charges are what the tariff charges per unit; the payable amount adds fixed charges, adjustments and taxes. "
        f"Billed as {state.CLASS_LABELS[plan.bill_plan.consumer_class]}. Tariff {plan.tariff.source_ref} "
        f"({plan.tariff.name}), in force from {plan.tariff.effective_from:%d %b %Y}."
    )
    if plan.monthly_saving_rs > 0.5:
        st.success(f"The plan saves about {state.rs(plan.monthly_saving_rs)} this month.", icon=":material/savings:")
    if plan.slab_note:
        st.warning(plan.slab_note["message"], icon=":material/warning:")
    for warning in dict.fromkeys(plan.bill_plan.warnings):  # keeps order, drops repeats
        st.warning(warning, icon=":material/warning:")

    with st.expander("Current habits, line by line"):
        _show_lines(plan.bill_baseline)
    with st.expander("With the plan, line by line"):
        _show_lines(plan.bill_plan)

    st.subheader("Quick bill check")
    st.caption("Enter the units from a bill to see what the tariff charges for them, with no appliance list.")
    tariff = tariff_for(year, month)
    billing_class, reason = resolve_consumer_class(
        home.sanctioned_load_kw, home.consumer_class, [int(round(b.units)) for b in home.recent_bills()], tariff
    )
    c1, c2 = st.columns(2)
    units = c1.number_input("Units imported", min_value=0, max_value=100000, value=300, step=1, key="quick_units")
    exported = c2.number_input("Units exported", min_value=0, max_value=100000, value=0, step=1, key="quick_export")
    peak_units, mdi = 0, 0.0
    if billing_class == "tou":
        c1, c2 = st.columns(2)
        peak_units = c1.number_input("Peak units", min_value=0, max_value=int(units), value=min(int(units), 90), step=1, key="quick_peak")
        mdi = c2.number_input("Maximum demand, MDI (kW)", min_value=0.0, max_value=100.0, value=0.0, step=0.1, key="quick_mdi")
    usage = MonthlyUsage(year, month, float(units), export_kwh=float(exported), peak_import_kwh=float(peak_units), max_demand_kw=mdi)
    settings = bill_settings(home, billing_class)
    quick = compute_bill(usage, settings, tariff)
    st.metric(f"Payable for {units:,} units (estimate)", state.rs(quick.payable), border=True)
    st.caption(f"{state.CLASS_LABELS[quick.consumer_class]}. {reason}")
    _show_lines(quick)
    note = slab_cliff(usage, settings, tariff)
    if note:
        st.warning(note["message"], icon=":material/warning:")
