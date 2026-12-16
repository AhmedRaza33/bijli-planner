"""Charts for the app.

They follow the dataviz rules: one axis, thin marks, hairline grid, a legend
for two or more series, a direct label on the solar curve, hover on, and a
table view beside every chart. Solar is always orange and flexible loads are
always blue (validated palette slots 2 and 1); fixed loads are context gray.
"""

from __future__ import annotations

import calendar

import numpy as np
import plotly.graph_objects as go
import streamlit as st

LIGHT = {
    "ink": "#191919",
    "ink2": "#666666",
    "grid": "#e7e7e7",
    "axis": "#c2c2c2",
    "surface": "#ffffff",
    "band": "#f1f1f1",
    "fixed": "#a9a9a9",
    "flexible": "#257de0",
    "solar": "#f47230",
}
DARK = {
    "ink": "#efefef",
    "ink2": "#9c9c9c",
    "grid": "#303030",
    "axis": "#474747",
    "surface": "#0e1117",  # Streamlit's dark background, so the 2px gaps match it
    "band": "#262730",
    "fixed": "#6b6b6b",
    "flexible": "#338ced",
    "solar": "#e76624",
}
HOURS = [f"{h:02d}:00" for h in range(24)]
FONT = "system-ui, -apple-system, 'Segoe UI', sans-serif"


def colors() -> dict[str, str]:
    try:
        dark = st.context.theme.type == "dark"
    except Exception:
        dark = False
    return DARK if dark else LIGHT


def _wash(hex_color: str, alpha: float = 0.10) -> str:
    r, g, b = (int(hex_color[i : i + 2], 16) for i in (1, 3, 5))
    return f"rgba({r},{g},{b},{alpha})"


def _layout(fig: go.Figure, c: dict, height: int, y_title: str, y_max: float) -> None:
    fig.update_layout(
        template="none",
        height=height,
        margin=dict(l=48, r=12, t=36, b=40),
        paper_bgcolor="rgba(0,0,0,0)",
        plot_bgcolor="rgba(0,0,0,0)",
        font=dict(family=FONT, color=c["ink2"], size=12),
        legend=dict(orientation="h", x=0, y=1.12, yanchor="bottom", traceorder="normal", font=dict(color=c["ink"])),
        hoverlabel=dict(font=dict(family=FONT)),
    )
    fig.update_yaxes(
        title=dict(text=y_title, font=dict(color=c["ink2"])),
        gridcolor=c["grid"],
        gridwidth=1,
        zeroline=True,
        zerolinecolor=c["axis"],
        zerolinewidth=1,
        range=[0, y_max],
        tickfont=dict(color=c["ink2"]),
        fixedrange=True,
    )


def day_timeline(fixed_kw, flexible_kw, solar_kw, peak_window: tuple[float, float], y_max: float, show_peak_label=True) -> go.Figure:
    """24-hour timeline: stacked load bars, solar as a filled curve, the peak window as a band."""
    c = colors()
    fig = go.Figure()
    start, end = peak_window
    # The band sits behind the data; on a category axis, category i is centred on i.
    fig.add_vrect(x0=start - 0.5, x1=end - 0.5, fillcolor=c["band"], line_width=0, layer="below")
    if show_peak_label:
        fig.add_annotation(
            x=(start + end) / 2 - 0.5,
            y=1.0,
            yref="paper",
            yanchor="top",
            text="Peak hours",
            showarrow=False,
            font=dict(color=c["ink2"], size=11),
        )
    bar = dict(width=0.72, hovertemplate="%{y:.2f} kW")
    fig.add_bar(
        x=HOURS, y=np.round(fixed_kw, 3), name="Fixed loads", marker=dict(color=c["fixed"], line=dict(color=c["surface"], width=2)), **bar
    )
    fig.add_bar(
        x=HOURS,
        y=np.round(flexible_kw, 3),
        name="Flexible loads",
        marker=dict(color=c["flexible"], line=dict(color=c["surface"], width=2)),
        **bar,
    )
    if np.max(solar_kw) > 0:
        fig.add_scatter(
            x=HOURS,
            y=np.round(solar_kw, 3),
            name="Solar",
            mode="lines",
            line=dict(color=c["solar"], width=2),
            fill="tozeroy",
            fillcolor=_wash(c["solar"]),
            hovertemplate="%{y:.2f} kW",
        )
        top = int(np.argmax(solar_kw))
        fig.add_annotation(
            x=HOURS[top],
            y=float(solar_kw[top]),
            text=f"Solar {solar_kw[top]:.1f} kW",
            showarrow=False,
            yshift=12,
            font=dict(color=c["ink"], size=11),
        )
    _layout(fig, c, 340, "kW", y_max)
    fig.update_layout(barmode="stack", barcornerradius=4, hovermode="x unified", bargap=0.0)
    fig.update_xaxes(
        type="category",
        tickmode="array",
        tickvals=HOURS[::3],
        ticktext=HOURS[::3],
        showgrid=False,
        linecolor=c["axis"],
        tickfont=dict(color=c["ink2"]),
        fixedrange=True,
    )
    return fig


def monthly_solar(kwh_by_month: list[float]) -> go.Figure:
    """Expected solar energy for each month of the year: one series, so no legend."""
    c = colors()
    months = [calendar.month_abbr[m] for m in range(1, 13)]
    fig = go.Figure()
    fig.add_bar(
        x=months,
        y=np.round(kwh_by_month, 0),
        marker=dict(color=c["solar"], line=dict(color=c["surface"], width=2)),
        width=0.4,
        hovertemplate="%{x}: %{y:,.0f} kWh<extra></extra>",
        showlegend=False,
    )
    best = int(np.argmax(kwh_by_month))
    worst = int(np.argmin(kwh_by_month))
    for i in {best, worst}:
        fig.add_annotation(
            x=months[i], y=kwh_by_month[i], text=f"{kwh_by_month[i]:,.0f}", showarrow=False, yshift=10, font=dict(color=c["ink"], size=11)
        )
    _layout(fig, c, 260, "kWh a month", max(kwh_by_month) * 1.18 if max(kwh_by_month) > 0 else 1)
    fig.update_layout(barcornerradius=4, hovermode="closest")
    fig.update_xaxes(showgrid=False, linecolor=c["axis"], tickfont=dict(color=c["ink2"]), fixedrange=True)
    return fig
