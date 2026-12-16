"""Screen 2: the electricity connection and recent bills."""

from __future__ import annotations

import pandas as pd
import streamlit as st

from app import state
from bijli.models.household import CLASS_CHOICES, UTILITIES, UTILITY_NAMES, BillRecord
from bijli.models.solar import cities, locations
from bijli.tariffs.bill import resolve_consumer_class
from bijli.tariffs.repository import tariff_for


def _value(x, default=None):
    """Editor cells come back as None, NaN or pd.NA when empty."""
    if x is None or pd.isna(x):
        return default
    return x


def bills_frame(bills: list[BillRecord]) -> pd.DataFrame:
    rows = [
        {"year": b.year, "month": b.month, "units": b.units, "peak_units": b.peak_units, "export_units": b.export_units}
        for b in sorted(bills, key=lambda b: (b.year, b.month))
    ]
    return pd.DataFrame(rows, columns=["year", "month", "units", "peak_units", "export_units"]).astype(
        {"year": "Int64", "month": "Int64", "units": "float", "peak_units": "float", "export_units": "float"}
    )


def frame_to_bills(df: pd.DataFrame) -> list[BillRecord]:
    bills = []
    for row in df.to_dict("records"):
        year, month, units = _value(row.get("year")), _value(row.get("month")), _value(row.get("units"))
        if year is None or month is None or units is None:
            continue
        bills.append(
            BillRecord(
                year=int(year),
                month=int(month),
                units=float(units),
                peak_units=_value(row.get("peak_units")),
                export_units=float(_value(row.get("export_units"), 0.0)),
            )
        )
    return bills


def render() -> None:
    home = state.home()
    st.title("Connection")
    st.caption(f"Editing: {home.name}")

    utilities = list(UTILITIES)
    home.utility = st.selectbox(
        "Electricity company",
        utilities,
        index=utilities.index(home.utility),
        format_func=UTILITY_NAMES.get,
        key=state.key("utility"),
    )
    city_names = cities()
    home.city = st.selectbox(
        "Nearest city with solar data",
        city_names,
        index=city_names.index(home.city) if home.city in city_names else 0,
        key=state.key("city"),
        help="Solar output comes from PVGIS data for these six cities.",
    )
    expected = locations()[home.city]["default_utility"]
    if home.utility != expected:
        st.caption(f"Most homes in {home.city} are on {UTILITY_NAMES[expected]}.")
    c1, c2 = st.columns(2)
    home.sanctioned_load_kw = c1.number_input(
        "Sanctioned load (kW)",
        min_value=0.5,
        max_value=100.0,
        value=float(home.sanctioned_load_kw),
        step=0.5,
        key=state.key("sanctioned"),
        help="Printed on the bill. Homes with 5 kW or more are billed on a time-of-use meter.",
    )
    home.phase = c2.radio("Phase", [1, 3], index=[1, 3].index(home.phase), horizontal=True, key=state.key("phase"))

    home.consumer_class = st.selectbox(
        "Tariff category",
        CLASS_CHOICES,
        index=CLASS_CHOICES.index(home.consumer_class),
        format_func=state.CLASS_LABELS.get,
        key=state.key("class"),
        help="Leave it to the app unless your bill says otherwise.",
    )
    status = st.empty()  # filled once the bills below are read, so it reflects this run's edits

    st.subheader("Recent bills")
    st.caption(
        "Units imported from the grid, from your last 1-12 bills. The app uses them to scale its appliance "
        "estimate and to work out protected status. TOU meters also show peak units; solar homes show exported units."
    )
    editor = state.editor_key("bills")
    base = editor + "_base"
    if editor not in st.session_state:  # fresh page: start from the household's bills
        st.session_state[base] = bills_frame(home.bills)
    edited = st.data_editor(
        st.session_state[base],
        key=editor,
        num_rows="dynamic",
        hide_index=True,
        column_config={
            "year": st.column_config.NumberColumn("Year", min_value=2020, max_value=2030, step=1, format="%d", required=True),
            "month": st.column_config.NumberColumn("Month", min_value=1, max_value=12, step=1, format="%d", required=True),
            "units": st.column_config.NumberColumn("Units imported", min_value=0, step=1, format="%d", required=True),
            "peak_units": st.column_config.NumberColumn("Peak units (TOU)", min_value=0, step=1, format="%d"),
            "export_units": st.column_config.NumberColumn("Units exported", min_value=0, step=1, format="%d"),
        },
    )
    home.bills = frame_to_bills(edited)
    year, month = st.session_state.period
    detected, reason = resolve_consumer_class(
        home.sanctioned_load_kw, home.consumer_class, [int(round(b.units)) for b in home.recent_bills()], tariff_for(year, month)
    )
    status.success(f"Billed as **{state.CLASS_LABELS[detected]}**. {reason}", icon=":material/check_circle:")

    st.subheader("Charges that change every month")
    st.caption("These sit outside the tariff. Leave them empty if you don't know them; the bill estimate says what is missing.")
    c1, c2 = st.columns(2)
    home.fca_rs_per_kwh = c1.number_input(
        "Fuel charges adjustment (Rs a unit)",
        value=home.fca_rs_per_kwh,
        step=0.01,
        format="%.4f",
        placeholder="Not known yet",
        key=state.key("fca"),
        help="NEPRA sets it after each month; it can be negative.",
    )
    home.electricity_duty_pct = c2.number_input(
        "Electricity duty (% of energy charges)",
        value=home.electricity_duty_pct,
        min_value=0.0,
        max_value=10.0,
        step=0.5,
        placeholder="Utility default",
        key=state.key("duty"),
        help="K-Electric lists 1.5%. Other companies default to 0%; set it if your bill shows it.",
    )
    c1, c2 = st.columns(2)
    home.ptv_fee_rs = c1.number_input(
        "PTV fee (Rs a month)", value=float(home.ptv_fee_rs), min_value=0.0, step=5.0, key=state.key("ptv")
    )
    home.filer = c2.toggle(
        "On the active taxpayer list",
        value=home.filer,
        key=state.key("filer"),
        help="People not on the list pay 7.5% advance income tax on bills of Rs 25,000 or more.",
    )
    st.page_link(state.PAGES["solar"], label="Next: solar and backup", icon=":material/arrow_forward:")
