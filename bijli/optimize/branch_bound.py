"""Our own branch and bound for the MILP, on top of our own simplex.

Each node is the LP relaxation with some integer variables' bounds
tightened. Solve it; if it is infeasible, or its value can't beat the best
whole-number plan found so far (the incumbent), prune it. If its solution is
already whole, it is a new incumbent. Otherwise branch:

- A one-go appliance whose start is split across several times (an SOS1
  group: exactly one start variable is 1) is branched on time: "starts at
  or before 13:00" against "starts after 13:00", split at the LP's average
  start. Fixing one y_s to 0 or 1 instead gives very lopsided trees.
- Otherwise pick the integer variable furthest from a whole number,
  z = 0.4 say, and branch into z <= 0 and z >= 1.

Depth-first order, diving toward where the LP leans, finds incumbents
early, which makes pruning bite.

The search tree can grow exponentially (the problem is NP-hard: see
docs/np_hardness.md), so this is for small cases; HiGHS adds cutting
planes, presolve and smarter branching to go further.
"""

from __future__ import annotations

import math
import time
from dataclasses import dataclass

import numpy as np

from .highs import highs_lp
from .lp_model import LinearModel
from .simplex import simplex


@dataclass
class BnBResult:
    status: str  # "optimal", "infeasible" or "limit"
    x: np.ndarray | None
    objective: float
    bound: float
    nodes: int
    lp_iterations: int
    max_depth: int
    incumbents: int


def branch_and_bound(
    model: LinearModel,
    lp: str = "simplex",
    max_nodes: int = 20_000,
    time_limit: float = 60.0,
    tol: float = 1e-6,
    sos1: bool = True,
) -> BnBResult:
    integer = np.flatnonzero(model.integer)
    groups = [np.array(g) for g in model.sos1_groups] if sos1 else []
    A_ub, A_eq = model.A_ub.toarray(), model.A_eq.toarray()
    started = time.perf_counter()

    def relax(lo: np.ndarray, hi: np.ndarray):
        if lp == "simplex":
            r = simplex(model.c, A_ub, model.b_ub, A_eq, model.b_eq, lo, hi)
            return r.status, r.x, r.objective + model.constant, r.iterations
        node = model.relaxed()
        node.lb, node.ub = lo, hi
        r = highs_lp(node)
        return r.status, r.x, r.objective, r.stats.get("iterations", 0)

    def gap(incumbent: float) -> float:
        """Prune nodes that can't beat the incumbent by more than this."""
        return 1e-6 + 1e-9 * abs(incumbent) if math.isfinite(incumbent) else 0.0

    best_x, best = None, math.inf
    stack = [(model.lb.copy(), model.ub.copy(), -math.inf, 0)]
    nodes = iterations = depth_max = incumbents = 0
    limited = False
    while stack:
        if nodes >= max_nodes or time.perf_counter() - started > time_limit:
            limited = True
            break
        lo, hi, parent, depth = stack.pop()
        if parent >= best - gap(best):
            continue
        status, x, value, its = relax(lo, hi)
        nodes += 1
        iterations += its
        depth_max = max(depth_max, depth)
        if status != "optimal" or value >= best - gap(best):
            continue
        frac = np.abs(x[integer] - np.round(x[integer]))
        if not len(integer) or frac.max() <= tol:
            best_x, best = x.copy(), value
            incumbents += 1
            continue
        split = _sos1_split(groups, x, tol)
        if split is not None:
            left, right, left_mass = split
            go_left, go_right = hi.copy(), hi.copy()
            go_left[right] = 0.0  # starts in the left part only
            go_right[left] = 0.0
            first, second = (go_right, go_left) if left_mass >= 0.5 else (go_left, go_right)
            stack += [(lo, first, value, depth + 1), (lo, second, value, depth + 1)]
            continue
        k = int(frac.argmax())
        j = int(integer[k])
        down_hi, up_lo = hi.copy(), lo.copy()
        down_hi[j] = math.floor(x[j])
        up_lo[j] = math.ceil(x[j])
        down = (lo, down_hi, value, depth + 1)
        up = (up_lo, hi, value, depth + 1)
        # Dive toward the nearer whole number first: push it last.
        if x[j] - math.floor(x[j]) >= 0.5:
            stack += [down, up]
        else:
            stack += [up, down]
    if limited:
        open_bound = min([s[2] for s in stack] + [best])
        return BnBResult("limit", best_x, best, open_bound, nodes, iterations, depth_max, incumbents)
    if best_x is None:
        return BnBResult("infeasible", None, math.inf, math.inf, nodes, iterations, depth_max, incumbents)
    return BnBResult("optimal", best_x, best, best, nodes, iterations, depth_max, incumbents)


def _sos1_split(groups: list[np.ndarray], x: np.ndarray, tol: float) -> tuple[np.ndarray, np.ndarray, float] | None:
    """The most split start group, cut at its average start: (left vars, right vars, LP weight on the left)."""
    best, choice = tol, None
    for g in groups:
        values = np.clip(x[g], 0.0, None)
        used = np.flatnonzero(values > tol)
        if len(used) < 2:
            continue
        spread = 1.0 - values.max()
        if spread > best:
            best, choice = spread, (g, values, used)
    if choice is None:
        return None
    g, values, used = choice
    mean = float((np.arange(len(g)) * values).sum() / values.sum())
    cut = min(max(int(math.floor(mean)), int(used[0])), int(used[-1]) - 1)  # both sides keep some weight
    return g[: cut + 1], g[cut + 1 :], float(values[: cut + 1].sum())
