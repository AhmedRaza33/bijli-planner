"""HiGHS through SciPy: the reference LP and MILP solver every own method is checked against."""

from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np
from scipy.optimize import Bounds, LinearConstraint, linprog, milp

from .lp_model import LinearModel


@dataclass
class SolverResult:
    status: str  # "optimal", "infeasible", "unbounded", "limit" or "error"
    x: np.ndarray | None
    objective: float
    duals_eq: np.ndarray | None = None  # d(objective)/d(b_eq)
    duals_ub: np.ndarray | None = None  # d(objective)/d(b_ub), never positive
    bound: float | None = None  # best proven lower bound (MILP)
    stats: dict = field(default_factory=dict)

    @property
    def ok(self) -> bool:
        return self.status == "optimal"


_LP_STATUS = {0: "optimal", 1: "limit", 2: "infeasible", 3: "unbounded", 4: "error"}


def highs_lp(model: LinearModel) -> SolverResult:
    res = linprog(
        model.c,
        A_ub=model.A_ub if model.A_ub.shape[0] else None,
        b_ub=model.b_ub if model.A_ub.shape[0] else None,
        A_eq=model.A_eq if model.A_eq.shape[0] else None,
        b_eq=model.b_eq if model.A_eq.shape[0] else None,
        bounds=np.c_[model.lb, model.ub],
        method="highs",
    )
    status = _LP_STATUS.get(res.status, "error")
    if status != "optimal":
        return SolverResult(status, None, float("inf"), stats={"message": res.message})
    duals_eq = np.asarray(res.eqlin.marginals) if model.A_eq.shape[0] else np.zeros(0)
    duals_ub = np.asarray(res.ineqlin.marginals) if model.A_ub.shape[0] else np.zeros(0)
    return SolverResult(
        "optimal",
        np.asarray(res.x),
        float(res.fun) + model.constant,
        duals_eq,
        duals_ub,
        bound=float(res.fun) + model.constant,
        stats={"iterations": int(getattr(res, "nit", 0))},
    )


def highs_milp(model: LinearModel, time_limit: float = 30.0, gap: float = 1e-9) -> SolverResult:
    constraints = []
    if model.A_ub.shape[0]:
        constraints.append(LinearConstraint(model.A_ub, -np.inf, model.b_ub))
    if model.A_eq.shape[0]:
        constraints.append(LinearConstraint(model.A_eq, model.b_eq, model.b_eq))
    res = milp(
        model.c,
        constraints=constraints,
        integrality=model.integer.astype(int),
        bounds=Bounds(model.lb, model.ub),
        options={"time_limit": time_limit, "mip_rel_gap": gap},
    )
    stats = {"nodes": int(getattr(res, "mip_node_count", 0) or 0), "message": res.message}
    if res.x is None:
        status = {2: "infeasible", 3: "unbounded"}.get(res.status, "error" if res.status != 1 else "limit")
        return SolverResult(status, None, float("inf"), stats=stats)
    status = "optimal" if res.status == 0 else "limit"
    bound = getattr(res, "mip_dual_bound", None)
    return SolverResult(
        status,
        np.asarray(res.x),
        float(res.fun) + model.constant,
        bound=None if bound is None else float(bound) + model.constant,
        stats=stats,
    )
