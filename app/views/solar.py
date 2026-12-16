"""Screen 3: solar panels, export rules and backup."""

from __future__ import annotations

import calendar

import pandas as pd
import streamlit as st

from app import charts, state
from bijli.models.household import EXPORT_MODES, StorageSystem
from bijli.models.solar import PVGIS_SETUP, daily_stats, monthly_kwh, solar_kw


def render() -> None:
    home = state.home()
    st.title("Solar and backup")
    st.caption(f"Editing: {home.name}")

    home.pv_kwp = st.number_input(
        "Solar panels (kW)",
        min_value=0.0,
        max_value=50.0,
        value=float(home.pv_kwp),
        step=0.5,
        key=state.key("pv"),
        help="The total panel size, such as 5 kW. Enter 0 if you have no solar.",
    )
    if home.pv_kwp > 0:
        home.export_mode = st.radio(
            "What happens to surplus solar",
            EXPORT_MODES,
            index=EXPORT_MODES.index(home.export_mode),
            format_func=state.EXPORT_LABELS.get,
            key=state.key("export"),
        )
        home.extra_loss_pct = st.slider(
            "Extra losses from shading and dust (%)",
            0,
            50,
            int(home.extra_loss_pct),
            key=state.key("loss"),
            help="On top of the 14% system losses already in the solar data.",
        )
        kwh = [monthly_kwh(home.city, m, home.pv_kwp, home.extra_loss_pct) for m in range(1, 13)]
        st.markdown(f"**Expected solar output in {home.city}**: about {sum(kwh):,.0f} kWh a year")
        st.plotly_chart(charts.monthly_solar(kwh), config={"displayModeBar": False}, key="solar_chart")
        best_kw = max(solar_kw(home.city, m, home.pv_kwp, "typical", home.extra_loss_pct).max() for m in range(1, 13))
        st.caption(
            f"A {home.pv_kwp:g} kW system never delivers {home.pv_kwp:g} kW all day: on a typical day its best hour "
            f"gives about {best_kw:.1f} kW. Data: {PVGIS_SETUP}. Tilt and direction can't be changed in the MVP."
        )
        with st.expander("Table view"):
            table = pd.DataFrame(
                {
                    "Month": [calendar.month_name[m] for m in range(1, 13)],
                    "kWh a month": [round(v) for v in kwh],
                    "kWh a day, typical": [round(daily_stats(home.city, m)["mean"] * home.pv_kwp * (1 - home.extra_loss_pct / 100), 1) for m in range(1, 13)],
                    "Hazy day (1 in 10)": [round(daily_stats(home.city, m)["p10"] * home.pv_kwp * (1 - home.extra_loss_pct / 100), 1) for m in range(1, 13)],
                }
            )
            st.dataframe(table, hide_index=True)
    else:
        home.export_mode = "none"

    st.subheader("Import limit")
    limited = st.toggle(
        "My main breaker limits how much I can draw at once",
        value=home.import_limit_kw is not None,
        key=state.key("limit_on"),
    )
    if limited:
        home.import_limit_kw = st.number_input(
            "Import limit (kW)",
            min_value=0.5,
            max_value=100.0,
            value=float(home.import_limit_kw or home.sanctioned_load_kw),
            step=0.5,
            key=state.key("limit"),
            help="The plan never schedules more than this from the grid at once.",
        )
    else:
        home.import_limit_kw = None

    st.subheader("Battery or UPS")
    st.info("Battery planning arrives in Phase 2. The MVP records your setup but plans without it.", icon=":material/info:")
    has_storage = st.toggle("I have a UPS or a battery", value=home.storage is not None, key=state.key("storage_on"))
    if has_storage:
        storage = home.storage or StorageSystem()
        c1, c2, c3 = st.columns(3)
        storage.setup = c1.selectbox(
            "Setup", ["ups", "hybrid"], index=["ups", "hybrid"].index(storage.setup),
            format_func={"ups": "UPS", "hybrid": "Hybrid inverter"}.get, key=state.key("setup"),
        )
        storage.chemistry = c2.selectbox(
            "Battery", ["lead_acid", "lithium"], index=["lead_acid", "lithium"].index(storage.chemistry),
            format_func={"lead_acid": "Lead-acid", "lithium": "Lithium (LiFePO4)"}.get, key=state.key("chem"),
        )
        storage.capacity_kwh = c3.number_input(
            "Capacity (kWh)", min_value=0.1, max_value=100.0, value=float(storage.capacity_kwh), step=0.1, key=state.key("cap")
        )
        home.storage = storage
    else:
        home.storage = None
    st.page_link(state.PAGES["appliances"], label="Next: appliances", icon=":material/arrow_forward:")
