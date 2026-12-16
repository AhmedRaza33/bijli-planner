"""Brute force: try every placement of every flexible load.

The ground truth for tests. With n loads and W choices each it checks W^n
combinations, so it only runs on tiny cases. Pausable loads are limited to
whole slots here; the greedy may split a slot, so on solar days it can beat
this whole-slot search, and the tests compare it against an LP instead.
"""

from __future__ import annotations

import itertools
import math

import numpy as np

from .problem import DayProblem, FlexibleLoad, Placement, Schedule
from .simulate import TOL, flows, shift_penalty_rs


def candidates(problem: DayProblem, load: FlexibleLoad) -> list[np.ndarray]:
    dt, T = problem.slot_hours, problem.T
    start, end = load.window
    options = []
    if load.kind == "one_go":
        profile = load.run_profile(dt)
        for s in range(start, end - len(profile) + 1):
            energy = np.zeros(T)
            energy[s : s + len(profile)] = profile
            options.append(energy)
        return options
    slots_needed = load.hours / dt
    if abs(slots_needed - round(slots_needed)) > 1e-9:
        raise ValueError(f"{load.name}: brute force needs whole-slot run times for pausable loads.")
    for chosen in itertools.combinations(range(start, end), int(round(slots_needed))):
        energy = np.zeros(T)
        energy[list(chosen)] = load.power_kw * dt
        options.append(energy)
    return options


def solve_brute_force(problem: DayProblem, max_combinations: int = 500_000) -> Schedule:
    lists = [candidates(problem, load) for load in problem.flexible]
    total = math.prod(len(options) for options in lists) if lists else 1
    if total > max_combinations:
        raise ValueError(f"Brute force would check {total:,} combinations; the limit is {max_combinations:,}.")
    keys = [load.key for load in problem.flexible]
    best_value, best_combo = math.inf, None
    for combo in itertools.product(*lists):
        energy_by_key = dict(zip(keys, combo))
        day = flows(problem, energy_by_key)
        if problem.import_limit_kw is not None and day.max_import_kw > problem.import_limit_kw + TOL:
            continue
        value = day.cost_rs + shift_penalty_rs(problem, energy_by_key)
        if value < best_value - 1e-9:
            best_value, best_combo = value, combo
    if best_combo is None:
        empty = {k: Placement(k, np.zeros(problem.T), feasible=False, note="no combination fits the limits") for k in keys}
        return Schedule(method="brute_force", placements=empty)
    placements = {k: Placement(k, energy) for k, energy in zip(keys, best_combo)}
    return Schedule(method="brute_force", placements=placements)
