"""Screen 1: what the app does, and which home to work on."""

from __future__ import annotations

import streamlit as st

from app import state
from bijli.models.household import UTILITY_NAMES
from bijli.samples import sample_homes


def render() -> None:
    st.title("Bijli planner")
    st.markdown(
        "Find the cheapest times to run your water motor, iron, washing machine and geyser under the current "
        "NEPRA tariff, without breaking any of your household's requirements."
    )
    st.info(
        "Every figure is an **estimate**. There is no live meter data, so hourly use comes from your appliances, "
        "scaled to match your bills. Rates come from SRO 279(I)/2026 and adjustments notified up to 9 Dec 2026.",
        icon=":material/info:",
    )

    home = state.home()
    with st.container(border=True):
        st.markdown(f"**Working on:** {home.name}")
        solar = f"{home.pv_kwp:g} kW of solar" if home.pv_kwp > 0 else "no solar"
        st.caption(
            f"{UTILITY_NAMES.get(home.utility, home.utility)} · {home.city} · {home.sanctioned_load_kw:g} kW sanctioned load · "
            f"{solar} · {len(home.appliances)} appliance types · {len(home.bills)} bills"
        )
        c1, c2 = st.columns(2)
        c1.page_link(state.PAGES["plan"], label="See today's plan", icon=":material/schedule:")
        c2.page_link(state.PAGES["bill"], label="See the month's bill", icon=":material/receipt_long:")

    st.subheader("Choose a home")
    tab_sample, tab_new, tab_saved = st.tabs(["Test homes", "My own home", "Saved homes"])

    with tab_sample:
        st.caption("The five fixed test homes from the design doc. Their bills are illustrative.")
        samples = sample_homes()
        name = st.selectbox("Test home", list(samples), key="sample_choice")
        if st.button("Load this home", type="primary", key="load_sample"):
            state.set_home(samples[name], "sample")
            st.toast(f"Loaded {name}.")
            st.rerun()

    with tab_new:
        st.caption("Starts with common appliances and library defaults. Change anything on the next screens.")
        if st.button("Start my own home", type="primary", key="start_own"):
            state.set_home(state.starter_home(), "new")
            st.switch_page(state.PAGES["connection"])

    with tab_saved:
        st.caption("Homes are saved in a SQLite file on this computer only (local_data/bijli.sqlite3).")
        store = state.store()
        saved = store.list_households()
        new_name = st.text_input("Save the current home as", value=home.name, key=state.key("save_name"))
        if st.button("Save", key="save_home"):
            home.name = new_name.strip() or home.name
            store.save_household(home)
            st.toast(f"Saved {home.name}.")
            st.rerun()
        if saved:
            labels = {row["id"]: f"{row['name']} (saved {row['updated_at'].replace('T', ' ')})" for row in saved}
            chosen = st.selectbox("Saved homes", list(labels), format_func=labels.get, key="saved_choice")
            c1, c2 = st.columns(2)
            if c1.button("Open", key="open_saved"):
                state.set_home(store.load_household(chosen), "saved")
                st.rerun()
            if c2.button("Delete", key="delete_saved"):
                store.delete_household(chosen)
                st.toast("Deleted.")
                st.rerun()
        else:
            st.caption("No saved homes yet.")
