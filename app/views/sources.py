"""Screen 9: where every number comes from."""

from __future__ import annotations

import calendar

import pandas as pd
import streamlit as st

from bijli.models.appliances import appliance_library
from bijli.models.prices import hour_text
from bijli.models.solar import PVGIS_SETUP
from bijli.tariffs import repository


def _months(months: list[int]) -> str:
    return ", ".join(calendar.month_abbr[m] for m in months)


def _date(d) -> str:
    return f"{d:%d %b %Y}" if d else ""


def _component_value(c: dict) -> str:
    basis = c["basis"]
    if basis.endswith("_user"):
        return "Entered by you"
    if basis == "per_kwh":
        months = [tuple(int(p) for p in m.split("-")) for m in c.get("billing_months", [])]
        names = [f"{calendar.month_abbr[m]} {y}" for y, m in months]
        span = f" on {names[0]}-{names[-1]} bills" if len(names) > 1 else (f" on {names[0]} bills" if names else "")
        return f"Rs {c['value']:g} a unit{span}"
    if "value_by_group" in c:
        by = c["value_by_group"]
        return f"K-Electric {by['KE']:g}%, others {by['XWDISCO']:g}%"
    if basis == "pct_if_bill_at_least":
        return f"{c['value']:g}% when the bill is Rs {c['threshold']:,} or more"
    return f"{c['value']:g}%"


def render() -> None:
    st.set_page_config(layout="wide")  # long notes and links read better at full width
    st.title("Sources and assumptions")
    st.caption("Every rate is stored as data with its source and dates. Data as of 15 Dec 2026.")

    st.subheader("Tariff versions")
    versions = [
        {
            "Version": v.id,
            "Source": v.source_ref,
            "Notified": _date(v.notified_on),
            "In force from": _date(v.effective_from),
            "Until": _date(v.effective_to) or "Still in force",
            "Status": v.status,
            "Review after": _date(v.review_after),
            "Link": v.source_url,
        }
        for v in repository.tariff_versions()
    ]
    st.dataframe(pd.DataFrame(versions), hide_index=True, column_config={"Link": st.column_config.LinkColumn("Link", display_text="SRO PDF")})
    st.caption("A new calendar-year tariff (CY 2027) is expected around January 2027. Check NEPRA before relying on later months.")

    st.subheader("Adjustments and taxes")
    components = [
        {
            "Item": c["label"],
            "Value": _component_value(c),
            "Source": c["source_ref"],
            "Note": c["note"],
            "Link": c["source_url"],
        }
        for c in repository.bill_components()
    ]
    st.dataframe(pd.DataFrame(components), hide_index=True, column_config={"Link": st.column_config.LinkColumn("Link", display_text="Source")})

    st.subheader("Export credit")
    rates = [
        {"Mode": r["mode"].replace("_", " ").capitalize(), "Rs a unit": r["rate"], "Basis": r["basis"], "Period": r["period"], "Source": r["source_ref"], "Note": r["note"]}
        for r in repository.export_rates()
    ]
    st.dataframe(pd.DataFrame(rates), hide_index=True)

    st.subheader("Peak hours")
    raw = repository._json("tou_windows.json")
    rows = []
    for group, windows in raw["windows"].items():
        for w in windows:
            rows.append(
                {
                    "Utility": "All ex-WAPDA companies" if group == "XWDISCO" else "K-Electric",
                    "Months": _months(w["months"]),
                    "Peak window": f"{hour_text(w['start'])}-{hour_text(w['end'])}",
                    "Source": raw["sources"][group]["ref"],
                }
            )
    st.dataframe(pd.DataFrame(rows), hide_index=True)

    st.subheader("Solar data")
    st.markdown(f"{PVGIS_SETUP}, hourly averages per city and month, retrieved 15 Dec 2026 from the EU Joint Research Centre.")

    st.subheader("Appliance defaults")
    library = [
        {"Appliance": t.name, "Watts": t.power_w, "Usual range (W)": f"{t.power_min_w:g}-{t.power_max_w:g}", "Source": t.source}
        for t in appliance_library().values()
    ]
    st.dataframe(pd.DataFrame(library), hide_index=True)

    st.subheader("Assumptions to know about")
    st.markdown(
        """
- **Protected status** uses the commonly applied rule (200 units or less in each of the last 6 months). The SRO doesn't restate it, so it is still to be verified.
- **GST** is charged on energy, fixed charges and adjustments; electricity duty on energy charges only.
- **Net metering** cancels off-peak units first, then peak units; any monthly surplus is valued at the Jul-Sep 2026 NAPPP.
- **The plan describes an average day of the month.** An appliance used 3 days a week counts as 3/7 of a run each day.
- **Maximum demand (MDI)** for TOU fixed charges is estimated from the plan's busiest hour.
- **Batteries, load-shedding and AC pre-cooling** are not planned in the MVP; they arrive in later phases.
"""
    )
