"""Screen 6: today's plan, the screen people use every day."""

from __future__ import annotations

import pandas as pd
import streamlit as st

from app import charts, state
from bijli.models.prices import hour_text
from bijli.planner import clock


def _why(item, plan) -> str:
    per = "a day" if item.run_share > 0.999 else "each time it runs"
    lines = [
        f"At its usual time ({item.usual_text}) it costs about {state.rs(item.usual_cost_rs)} {per}.",
        f"In the plan ({item.planned_text}) it costs about {state.rs(item.plan_cost_rs)}.",
    ]
    if item.solar_share > 0.01:
        credit = plan.problem.surplus_value
        lines.append(
            f"About {item.solar_share:.0%} of its energy comes from solar that would otherwise "
            + (f"be exported for Rs {credit:.2f} a unit." if credit > 0 else "go to waste.")
        )
    lines.append(plan.prices.note)
    lines.append("Before adjustments and tax.")
    return " ".join(lines)


def render() -> None:
    home = state.home()
    st.title("Today's plan")
    st.caption(f"{home.name}")

    c1, c2 = st.columns([3, 2])
    with c1:
        state.month_picker()
    with c2:
        scenario = st.segmented_control(
            "Day type",
            list(state.SCENARIO_LABELS),
            format_func=state.SCENARIO_LABELS.get,
            default=st.session_state.scenario,
            key="scenario_picker",
            help="Typical is the average day; hazy is the 1-in-10 dull day; clear is the 9-in-10 bright day.",
            disabled=home.pv_kwp <= 0,
        )
        if scenario:
            st.session_state.scenario = scenario
    plan = state.current_plan(st.session_state.scenario if home.pv_kwp > 0 else "typical")

    monthly = plan.bill_plan.net_cost
    c1, c2, c3 = st.columns(3)
    c1.metric(
        "Bill this month with the plan",
        state.rs(monthly),
        help="Estimate after tax and export credit, for a month of typical days.",
        border=True,
    )
    c2.metric(
        "Saving against current habits",
        state.rs(plan.monthly_saving_rs),
        help="Difference between the two monthly bill estimates.",
        border=True,
    )
    peak_before, peak_after = plan.usage_baseline.peak_import_kwh, plan.usage_plan.peak_import_kwh
    if plan.billing_class == "tou":
        c3.metric(
            "Peak-hour units",
            f"{peak_after:,.0f}",
            delta=f"{peak_after - peak_before:,.0f} vs habits",
            delta_color="inverse",
            border=True,
        )
    else:
        solar = plan.plan_flows.solar_kwh
        used = plan.plan_flows.self_use_kwh / solar if solar > 0 else 0
        c3.metric("Solar used at home", f"{used:.0%}" if solar > 0 else "No solar", border=True)
    if plan.plan_bill_range:
        low, high = plan.plan_bill_range
        st.caption(f"Estimate: between {state.rs(low)} (clear month) and {state.rs(high)} (hazy month). {plan.tariff.source_ref}.")
    else:
        st.caption(f"Estimate. Tariff: {plan.tariff.source_ref}, in force from {plan.tariff.effective_from:%d %b %Y}.")

    view = st.segmented_control(
        "Show",
        ["plan", "habits"],
        format_func={"plan": "With the plan", "habits": "Current habits"}.get,
        default="plan",
        key="timeline_view",
        label_visibility="collapsed",
    )
    flows = plan.baseline_flows if view == "habits" else plan.plan_flows
    y_max = 1.15 * max(
        plan.plan_flows.load_kw.max(), plan.baseline_flows.load_kw.max(), plan.plan_flows.solar_kw.max(), 0.5
    )
    st.plotly_chart(
        charts.day_timeline(flows.fixed_kw, flows.flexible_kw, flows.solar_kw, plan.prices.peak_window, y_max),
        config={"displayModeBar": False},
        key="timeline",
    )
    peak = f"{hour_text(plan.prices.peak_window[0])}-{hour_text(plan.prices.peak_window[1])}"
    st.caption(
        f"Gray band: peak hours ({peak}). Day cost {state.rs(plan.baseline_flows.cost_rs)} with current habits, "
        f"{state.rs(plan.plan_flows.cost_rs)} with the plan, before adjustments and tax."
    )

    st.subheader("What to do")
    items = sorted(plan.items, key=lambda i: (i.first_slot is None, i.first_slot if i.first_slot is not None else 0))
    if not items:
        st.caption("No flexible appliances. Mark the water motor, iron, washing machine or geyser as flexible to get a plan.")
    for item in items:
        with st.container(border=True):
            left, right = st.columns([5, 1], vertical_alignment="center")
            with left:
                st.checkbox(
                    f"**{item.planned_text}** · {item.name}",
                    key=f"done_{plan.year}_{plan.month}_{plan.scenario}_{item.key}",
                    help="Tick it off when it's done.",
                )
                st.markdown(item.reason)
            with right:
                with st.popover("Why?"):
                    st.markdown(_why(item, plan))

    for warning in plan.warnings:
        st.warning(warning, icon=":material/warning:")
    if plan.violations:
        st.error("Some loads could not be scheduled: " + " ".join(plan.violations), icon=":material/error:")
    st.caption(f"{plan.class_reason} {plan.k_note}")

    with st.expander("Hour-by-hour table"):
        table = pd.DataFrame(
            {
                "Hour": [f"{clock(t)}-{clock(t + 1)}" for t in range(24)],
                "Price (Rs/kWh)": plan.prices.import_price.round(2),
                "Solar (kW)": flows.solar_kw.round(2),
                "Fixed loads (kW)": flows.fixed_kw.round(2),
                "Flexible loads (kW)": flows.flexible_kw.round(2),
                "Import (kW)": flows.import_kw.round(2),
                "Export (kW)": flows.export_kw.round(2),
            }
        )
        st.dataframe(table, hide_index=True)

    c1, c2 = st.columns(2)
    if c1.button("Save this plan", key="save_plan", help="Saves the home and this run on this computer."):
        store = state.store()
        household_id = store.save_household(home)
        store.save_run(household_id, plan, home)
        st.toast("Saved.")
    c2.caption(f"Solved with {plan.schedule.method} in {plan.schedule.solve_ms:.1f} ms.")
    with st.expander("Saved plans for this home"):
        store = state.store()
        saved = {row["name"]: row["id"] for row in store.list_households()}
        if home.name in saved:
            runs = store.list_runs(saved[home.name])
            if runs:
                table = pd.DataFrame(
                    {
                        "Saved": [r["created_at"].replace("T", " ")[:16] for r in runs],
                        "Month": [state.period_label((r["year"], r["month"])) for r in runs],
                        "Day type": [state.SCENARIO_LABELS.get(r["scenario"], r["scenario"]) for r in runs],
                        "Method": [r["algorithm"] for r in runs],
                        "Tariff": [r["tariff_version_id"] for r in runs],
                        "Bill, habits": [state.rs(r["bill_habits"]) for r in runs],
                        "Bill, plan": [state.rs(r["bill_plan"]) for r in runs],
                    }
                )
                st.dataframe(table, hide_index=True)
            else:
                st.caption("No saved plans yet.")
        else:
            st.caption("This home hasn't been saved yet.")
