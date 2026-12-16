"""PARTITION reduces to day planning: why the exact methods can take exponential time.

PARTITION: given positive integers a_1..a_n, can they be split into two
groups with equal sums? It is NP-complete (Karp, 1972).

The reduction builds, in O(n) time, a day with two one-hour slots, no
solar, a flat price and an import limit of S/2 kW (S = sum of a_i), and one
one-go appliance per number: a_i kW for one hour, allowed in either slot.
Every appliance must run, so the plan is feasible exactly when the loads
in each slot sum to at most S/2, that is, exactly S/2 each: a partition.
Checking a given plan is polynomial, so deciding whether one-go loads fit
under an import limit is NP-complete, and minimising cost is NP-hard.

With T slots it is bin packing, which is NP-hard in the strong sense
(from 3-PARTITION), so no pseudo-polynomial algorithm exists either unless
P = NP. With two slots a subset-sum DP decides it in O(n S) time, which is
pseudo-polynomial: polynomial in S, but S is exponential in its bit length.
See docs/np_hardness.md for the full argument.
"""

from __future__ import annotations

import itertools

import numpy as np

from .problem import DayProblem, FlexibleLoad


def partition_day(numbers: list[int]) -> DayProblem:
    """The day problem built from a PARTITION instance."""
    if not numbers or any(int(a) != a or a <= 0 for a in numbers):
        raise ValueError("PARTITION needs positive whole numbers.")
    total = sum(numbers)
    loads = [FlexibleLoad(f"a{i}", f"Load {i + 1} ({a} kW)", "one_go", float(a), 1.0, (0, 2), 0) for i, a in enumerate(numbers)]
    return DayProblem(
        slot_hours=1.0,
        solar_kw=np.zeros(2),
        fixed_load_kw=np.zeros(2),
        import_price=np.full(2, 30.0),
        export_credit=0.0,
        export_allowed=False,
        flexible=loads,
        import_limit_kw=total / 2,
        shift_penalty=0.0,
    )


def plan_fits(numbers: list[int], method: str = "milp") -> tuple[bool, list[int] | None]:
    """Solve the built day; if every load fits, read the partition back from the slots they run in."""
    from . import solve

    problem = partition_day(numbers)
    schedule = solve(problem, method)
    if not all(p.feasible for p in schedule.placements.values()) or schedule.status == "failed":
        return False, None
    first = [i for i, load in enumerate(problem.flexible) if schedule.placements[load.key].energy_kwh[0] > 1e-9]
    return True, first


def partition_brute_force(numbers: list[int]) -> list[int] | None:
    """Try all 2^n subsets: the exponential baseline."""
    total = sum(numbers)
    if total % 2:
        return None
    for r in range(len(numbers) + 1):
        for subset in itertools.combinations(range(len(numbers)), r):
            if 2 * sum(numbers[i] for i in subset) == total:
                return list(subset)
    return None


def partition_dp(numbers: list[int]) -> list[int] | None:
    """Subset-sum DP over reachable sums, O(n S): pseudo-polynomial."""
    total = sum(numbers)
    if total % 2:
        return None
    half = total // 2
    came_from: list[int | None] = [None] * (half + 1)  # index of the number that first reached each sum
    reachable = [False] * (half + 1)
    reachable[0] = True
    for i, a in enumerate(numbers):
        for s in range(half, a - 1, -1):  # downwards, so each number is used at most once
            if not reachable[s] and reachable[s - a]:
                reachable[s] = True
                came_from[s] = i
    if not reachable[half]:
        return None
    subset, s = [], half
    while s > 0:
        i = came_from[s]
        subset.append(i)
        s -= numbers[i]
    return sorted(subset)
