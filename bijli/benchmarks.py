"""Benchmarks: measured running times against the complexities the report claims.

Run:  python -m bijli.benchmarks            (about a minute)
      python -m bijli.benchmarks --quick    (a few seconds, smaller sizes)

Writes docs/benchmarks/results.json (read by the website's Algorithms page)
and one PNG per experiment. Each series gets a least-squares slope on a
log-log scale: a slope near k means time grows like n^k.
"""

from __future__ import annotations

import argparse
import json
import math
import platform
import random
import statistics
import time
from dataclasses import replace
from datetime import datetime, timezone
from pathlib import Path

import numpy as np

OUT = Path(__file__).resolve().parent.parent / "docs" / "benchmarks"

# Categorical slots in fixed order (validated palette, light mode); a method keeps its colour in every chart.
COLORS = {
    "greedy": "#257de0", "dp": "#f47230", "lp": "#00b894", "simplex": "#f2a600",
    "milp": "#ee7fac", "bnb": "#008a17", "brute_force": "#6a4ce2",
    "fast": "#257de0", "baseline": "#f47230",
}
INK, INK_2, GRID = "#191919", "#666666", "#e5e5e5"


def timed(fn, repeat: int = 3) -> float:
    """Median wall time of fn() in milliseconds."""
    runs = []
    for _ in range(repeat):
        started = time.perf_counter()
        fn()
        runs.append((time.perf_counter() - started) * 1000)
    return statistics.median(runs)


def slope(xs: list[float], ys: list[float]) -> float | None:
    pts = [(math.log(x), math.log(y)) for x, y in zip(xs, ys) if x > 0 and y > 0]
    if len(pts) < 2:
        return None
    a, _ = np.polyfit([p[0] for p in pts], [p[1] for p in pts], 1)
    return round(float(a), 2)


def growth(xs: list[float], ys: list[float]) -> float | None:
    """Average factor by which time multiplies per unit step of x: about 2 for O(2^n)."""
    pts = [(x, math.log(y)) for x, y in zip(xs, ys) if y > 0]
    if len(pts) < 2:
        return None
    b, _ = np.polyfit([p[0] for p in pts], [p[1] for p in pts], 1)
    return round(float(math.exp(b)), 2)


def series(name: str, key: str, xs: list[float], ys: list[float]) -> dict:
    return {"name": name, "key": key, "x": xs, "y": [round(y, 4) for y in ys], "slope": slope(xs, ys), "growth": growth(xs, ys)}


# --- experiments ---------------------------------------------------------------------------------


def day_solvers(quick: bool) -> dict:
    """Every day method on the TOU solar home in July, at 60-, 30- and 15-minute slots."""
    from .optimize import solve
    from .planner import plan_day
    from .samples import sample_homes

    home = sample_homes()["TOU home with 5 kW of solar (Lahore)"]
    sizes = [60, 30] if quick else [60, 30, 15]
    methods = [("greedy", "Greedy"), ("dp", "Greedy + battery DP"), ("lp", "LP relaxation (HiGHS)"), ("simplex", "LP relaxation (our simplex)"),
               ("milp", "MILP (HiGHS)"), ("bnb", "Branch and bound (ours)")]
    problems = {m: plan_day(home, 2026, 7, slot_minutes=m, detail=False, method="greedy").problem for m in sizes}
    out = []
    for key, name in methods:
        xs, ys = [], []
        for m in sizes:
            p = problems[m]
            if key == "simplex" and p.T > 48:
                continue  # dense tableau: too slow past 48 slots to be worth the wait
            ys.append(timed(lambda: solve(p, key), repeat=1 if key in ("bnb", "simplex") else 3))
            xs.append(p.T)
        out.append(series(name, key, xs, ys))
    return {"id": "day_solvers", "title": "Planning one day", "x_label": "Slots in the day (T)", "y_label": "Time (ms)", "series": out,
            "note": "The TOU home with solar in July: 5 flexible loads, a pre-cooled AC, a demand charge."}


def battery_levels(quick: bool) -> dict:
    """Battery DP: all starting levels (cyclic day, O(T L^3)) against a known start (O(T L^2))."""
    from .optimize.battery_dp import solve_battery_dp
    from .planner import plan_day
    from .samples import sample_homes

    plan = plan_day(sample_homes()["Hybrid home with a lithium battery (Karachi)"], 2026, 7, detail=False, method="greedy", slot_minutes=15)
    p = plan.problem
    fixed = replace(p, battery=replace(p.battery, start_kwh=p.battery.min_kwh))
    levels = [20, 40, 80] if quick else [20, 40, 80, 160]
    cyc = [timed(lambda: solve_battery_dp(p, plan.planned_energy, levels=L), 1) for L in levels]
    one = [timed(lambda: solve_battery_dp(fixed, plan.planned_energy, levels=L), 1) for L in levels]
    return {"id": "battery_dp", "title": "Battery DP over charge levels", "x_label": "Charge levels (L)", "y_label": "Time (ms)",
            "series": [series("Any start (cyclic day)", "dp", levels, cyc), series("Known start", "greedy", levels, one)],
            "note": f"T = {p.T} slots. In theory the cyclic day grows like L^3 and a known start like L^2; the inner minimum runs in numpy, so at these sizes the known start still looks linear."}


def segment_tree(quick: bool) -> dict:
    from .optimize.segment_tree import NaiveRanges, SegmentTree

    sizes = [256, 1024, 4096] if quick else [256, 1024, 4096, 16384]
    fast, slow = [], []
    for n in sizes:
        rng = random.Random(n)
        ops = []
        for _ in range(n):
            a = rng.randrange(n)
            b = rng.randrange(a, n)
            ops.append((a, b, rng.uniform(-1, 1)))

        def run(cls):
            s = cls(np.zeros(n))
            for a, b, v in ops:
                s.add(a, b, v)
                s.min(a, b)

        fast.append(timed(lambda: run(SegmentTree), 1))
        slow.append(timed(lambda: run(NaiveRanges), 1))
    return {"id": "segment_tree", "title": "Range updates and queries", "x_label": "Array size n (= operations)", "y_label": "Time (ms)",
            "series": [series("Segment tree, O(n log n)", "fast", sizes, fast), series("Plain array, O(n^2)", "baseline", sizes, slow)]}


def strings(quick: bool) -> dict:
    from .text import kmp_search, naive_search

    n = 20000
    sizes = [8, 32, 128] if quick else [8, 32, 128, 512]
    text = "a" * n + "b"
    k_c, n_c = [], []
    for m in sizes:
        pattern = "a" * (m - 1) + "b"
        k_c.append(kmp_search(text, pattern).comparisons)
        n_c.append(naive_search(text, pattern).comparisons)
    return {"id": "string_matching", "title": "Worst case for the naive scan", "x_label": "Pattern length m", "y_label": "Character comparisons",
            "series": [series("KMP, O(n + m)", "fast", sizes, k_c), series("Naive, O(n m)", "baseline", sizes, n_c)],
            "note": f"Text of {n:,} a's then b; pattern of m - 1 a's then b. The naive scan rereads almost the whole pattern at every shift; KMP never moves back in the text."}


def edit_distance_time(quick: bool) -> dict:
    from .text import edit_distance

    sizes = [50, 100, 200, 400] if quick else [50, 100, 200, 400, 800]
    rng = random.Random(1)
    ys = []
    for n in sizes:
        a = "".join(rng.choice("abcd") for _ in range(n))
        b = "".join(rng.choice("abcd") for _ in range(n))
        ys.append(timed(lambda: edit_distance(a, b), 1))
    return {"id": "edit_distance", "title": "Edit distance of two strings of length n", "x_label": "Length n", "y_label": "Time (ms)",
            "series": [series("Wagner-Fischer DP, O(n^2)", "fast", sizes, ys)]}


def covering_knapsack(quick: bool) -> dict:
    from .slab_guard import cover_brute_force, cover_dp

    ks = [4, 8, 12] if quick else [4, 8, 12, 14, 16, 18]
    dp_t, bf_t = [], []
    for k in ks:
        rng = random.Random(k)
        units = [rng.randint(1, 15) for _ in range(k)]
        comfort = [float(rng.randint(1, 5)) for _ in range(k)]
        need = sum(units) // 2
        dp_t.append(timed(lambda: cover_dp(units, comfort, need), 3))
        bf_t.append(timed(lambda: cover_brute_force(units, comfort, need), 1))
    return {"id": "slab_guard", "title": "Slab guard: choosing saving actions", "x_label": "Saving actions K", "y_label": "Time (ms)",
            "series": [series("DP, O(K V)", "fast", ks, dp_t), series("All subsets, O(2^K K)", "baseline", ks, bf_t)],
            "note": "V, the units to save, is half the total the actions could save.", "log_x": False}


def brute_vs_exact(quick: bool) -> dict:
    """Exhaustive search over one-go start times against the MILP, as appliances are added."""
    from .optimize import FlexibleLoad, solve
    from .optimize.problem import DayProblem

    counts = [1, 2, 3] if quick else [1, 2, 3, 4]
    rng = random.Random(3)
    solar = np.clip(np.sin(np.linspace(0, np.pi, 24)) * 4 - 0.5, 0, None)
    price = np.where((np.arange(24) >= 18) & (np.arange(24) < 22), 46.85, 34.53)
    bf_t, milp_t = [], []
    for n in counts:
        loads = [FlexibleLoad(f"j{i}", f"Load {i}", "one_go", rng.choice([0.5, 1.0, 1.8]), rng.choice([1.0, 2.0]), (6, 22), 18) for i in range(n)]
        p = DayProblem(1.0, solar, np.full(24, 0.6), price, 8.13, True, loads, import_limit_kw=5.0)
        bf_t.append(timed(lambda: solve(p, "brute_force"), 1))
        milp_t.append(timed(lambda: solve(p, "milp"), 3))
    return {"id": "brute_force", "title": "Exact answers as one-go appliances are added", "x_label": "One-go appliances", "y_label": "Time (ms)",
            "series": [series("Brute force, O(T^n)", "brute_force", counts, bf_t), series("MILP (HiGHS)", "milp", counts, milp_t)],
            "note": "Exhaustive search multiplies its work by about 16 start times per appliance.", "log_x": False}


def sorting(quick: bool) -> dict:
    from .optimize.sorting import merge_sort

    sizes = [1000, 4000, 16000] if quick else [1000, 4000, 16000, 64000]
    ms, builtin = [], []
    for n in sizes:
        data = [random.random() for _ in range(n)]
        ms.append(timed(lambda: merge_sort(data), 1))
        builtin.append(timed(lambda: sorted(data), 3))
    return {"id": "sorting", "title": "Sorting the greedy's energy pieces", "x_label": "Items n", "y_label": "Time (ms)",
            "series": [series("Our merge sort, O(n log n)", "fast", sizes, ms), series("Python's Timsort (C)", "baseline", sizes, builtin)]}


EXPERIMENTS = [day_solvers, battery_levels, segment_tree, strings, edit_distance_time, covering_knapsack, brute_vs_exact, sorting]


def plot(result: dict, path: Path) -> None:
    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    from matplotlib.ticker import FixedLocator, NullLocator

    n = len(result["series"])
    fig, ax = plt.subplots(figsize=(6.4, 4.2 + 0.22 * ((n + 1) // 2)), dpi=150)
    for s in result["series"]:
        if result.get("log_x", True):
            label = s["name"] + (f"  (slope {s['slope']})" if s.get("slope") is not None else "")
        else:
            label = s["name"] + (f"  (x{s['growth']} per step)" if s.get("growth") is not None else "")
        ax.plot(s["x"], s["y"], color=COLORS.get(s["key"], INK), linewidth=2, marker="o", markersize=5, label=label)
    if result.get("log_x", True):
        ax.set_xscale("log")
    ax.set_yscale("log")
    xs = sorted({x for s in result["series"] for x in s["x"]})
    ax.xaxis.set_major_locator(FixedLocator(xs))
    ax.xaxis.set_minor_locator(NullLocator())
    ax.set_xticklabels([f"{x:,g}" for x in xs])
    ax.set_title(result["title"], color=INK, fontsize=11, loc="left")
    ax.set_xlabel(result["x_label"], color=INK_2, fontsize=9)
    ax.set_ylabel(result["y_label"], color=INK_2, fontsize=9)
    ax.grid(True, which="major", color=GRID, linewidth=0.8)
    ax.tick_params(colors=INK_2, labelsize=8)
    for side in ("top", "right"):
        ax.spines[side].set_visible(False)
    for side in ("left", "bottom"):
        ax.spines[side].set_color(GRID)
    if n > 1:  # below the plot, so it never covers a line
        ax.legend(frameon=False, fontsize=8, labelcolor=INK, loc="upper left", bbox_to_anchor=(0.0, -0.16), ncol=2)
    fig.tight_layout()
    fig.savefig(path)
    plt.close(fig)


def run(quick: bool = False, out: Path = OUT, only: list[str] | None = None) -> dict:
    out.mkdir(parents=True, exist_ok=True)
    results = []
    if only and (out / "results.json").exists():  # keep the other experiments' last results
        kept = json.loads((out / "results.json").read_text(encoding="utf-8"))["experiments"]
        results = [r for r in kept if r["id"] not in {e.__name__ for e in EXPERIMENTS if e.__name__ in only} and r.get("fn") not in only]
    for experiment in EXPERIMENTS:
        if only and experiment.__name__ not in only:
            continue
        started = time.perf_counter()
        result = experiment(quick)
        result["fn"] = experiment.__name__
        result["seconds"] = round(time.perf_counter() - started, 2)
        results = [r for r in results if r["id"] != result["id"]]
        plot(result, out / f"{result['id']}.png")
        results.append(result)
        print(f"{result['id']:18s} {result['seconds']:6.1f}s  " + ", ".join(
            f"{s['key']} {'slope ' + str(s['slope']) if result.get('log_x', True) else 'x' + str(s['growth']) + ' per step'}" for s in result["series"]))
    report = {
        "generated": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "machine": f"{platform.processor() or platform.machine()}, Python {platform.python_version()}",
        "quick": quick,
        "experiments": results,
    }
    (out / "results.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--quick", action="store_true", help="smaller sizes, a few seconds")
    parser.add_argument("--only", nargs="*", help="experiment function names to run")
    parser.add_argument("--replot", action="store_true", help="redraw the PNGs from results.json without rerunning")
    args = parser.parse_args()
    if args.replot:
        for experiment in json.loads((OUT / "results.json").read_text(encoding="utf-8"))["experiments"]:
            plot(experiment, OUT / f"{experiment['id']}.png")
    else:
        run(args.quick, only=args.only)
