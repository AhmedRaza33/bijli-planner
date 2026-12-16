"""The battery problem as a shortest path in a layered graph.

Node (t, l) means "level l at the start of slot t". An edge from (t, l) to
(t + 1, l2) costs what slot t costs if the battery moves from l to l2. A
path from the starting level through all T layers is one battery schedule,
and its length is the day's cost, so the cheapest schedule is the shortest
path. A super-sink joins every final level that is at least the starting
level (the day must end with at least the starting charge).

Edges are negative where solar is exported (the export credit is income).
- DAG relaxation: relax edges in topological (layer) order. O(V + E), and
  correct with negative edges because the graph has no cycles. This is
  exactly the battery DP.
- Bellman-Ford: relax every edge up to V - 1 times. O(V E). Also correct
  with negative edges, and would detect negative cycles, but much slower.
- Dijkstra: finalizes the closest unfinished node each step. O(E log V),
  but only correct when no edge is negative. On export edges it can
  finalize a node too early: dijkstra_counterexample() shows a real case.
  Because every source-to-sink path in a layered graph has the same number
  of edges, adding a constant to every edge makes them all non-negative
  without changing which path is shortest, and then Dijkstra is safe.
"""

from __future__ import annotations

import heapq
import math
from dataclasses import dataclass, field

import numpy as np

from .battery_dp import base_series, level_grid, slot_costs
from .problem import BatterySpec, DayProblem


@dataclass
class Graph:
    n: int
    adj: list[list[tuple[int, float]]]
    labels: list[str] = field(default_factory=list)

    @property
    def edges(self) -> list[tuple[int, int, float]]:
        return [(u, v, w) for u in range(self.n) for v, w in self.adj[u]]

    @property
    def m(self) -> int:
        return sum(len(a) for a in self.adj)

    def shifted(self, delta: float) -> Graph:
        return Graph(self.n, [[(v, w + delta) for v, w in a] for a in self.adj], self.labels)


@dataclass
class PathResult:
    dist: list[float]
    pred: list[int | None]
    relaxations: int  # edge checks
    passes: int = 0  # Bellman-Ford rounds
    negative_cycle: bool = False

    def path_to(self, target: int) -> list[int]:
        if not math.isfinite(self.dist[target]):
            return []
        path = [target]
        while self.pred[path[-1]] is not None:
            path.append(self.pred[path[-1]])
        return path[::-1]


@dataclass
class LayeredGraph:
    graph: Graph
    start_level: int
    sink: int
    levels: np.ndarray
    slots: int

    def node(self, t: int, l: int) -> int:
        return t * len(self.levels) + l

    @property
    def source(self) -> int:
        return self.node(0, self.start_level)


def battery_graph(problem: DayProblem, energy_by_key=None, thermal=None, levels: int = 10, start_level: int | None = None) -> LayeredGraph:
    """The layered graph of the battery DP, for a fixed starting level."""
    spec = problem.battery
    if spec is None:
        raise ValueError("The battery graph needs a battery.")
    lv = level_grid(problem, levels)
    n_lv, T = len(lv), problem.T
    if start_level is None:
        start = spec.start_kwh if spec.start_kwh is not None else spec.max_kwh
        start_level = int(np.abs(lv - start).argmin())
    base, backed = base_series(problem, energy_by_key, thermal)
    sink = (T + 1) * n_lv
    adj: list[list[tuple[int, float]]] = [[] for _ in range(sink + 1)]
    labels = [f"t{t} {lv[l]:.2f} kWh" for t in range(T + 1) for l in range(n_lv)] + ["end"]
    for t in range(T):
        cost = slot_costs(problem, base, backed, t, lv)
        for a in range(n_lv):
            for b in range(n_lv):
                if math.isfinite(cost[a, b]):
                    adj[t * n_lv + a].append(((t + 1) * n_lv + b, float(cost[a, b])))
    for b in range(n_lv):
        if lv[b] >= lv[start_level] - 1e-9:
            adj[T * n_lv + b].append((sink, 0.0))
    return LayeredGraph(Graph(sink + 1, adj, labels), start_level, sink, lv, T)


def topological_order(graph: Graph) -> list[int]:
    """Kahn's algorithm."""
    indegree = [0] * graph.n
    for u in range(graph.n):
        for v, _ in graph.adj[u]:
            indegree[v] += 1
    ready = [u for u in range(graph.n) if indegree[u] == 0]
    order = []
    while ready:
        u = ready.pop()
        order.append(u)
        for v, _ in graph.adj[u]:
            indegree[v] -= 1
            if indegree[v] == 0:
                ready.append(v)
    if len(order) != graph.n:
        raise ValueError("The graph has a cycle.")
    return order


def dag_shortest_paths(graph: Graph, source: int, order: list[int] | None = None) -> PathResult:
    dist = [math.inf] * graph.n
    pred: list[int | None] = [None] * graph.n
    dist[source] = 0.0
    checks = 0
    for u in order or topological_order(graph):
        if not math.isfinite(dist[u]):
            continue
        for v, w in graph.adj[u]:
            checks += 1
            if dist[u] + w < dist[v] - 1e-12:
                dist[v] = dist[u] + w
                pred[v] = u
    return PathResult(dist, pred, checks, passes=1)


def bellman_ford(graph: Graph, source: int) -> PathResult:
    dist = [math.inf] * graph.n
    pred: list[int | None] = [None] * graph.n
    dist[source] = 0.0
    edges = graph.edges
    checks = passes = 0
    for _ in range(graph.n - 1):
        passes += 1
        changed = False
        for u, v, w in edges:
            checks += 1
            if math.isfinite(dist[u]) and dist[u] + w < dist[v] - 1e-12:
                dist[v] = dist[u] + w
                pred[v] = u
                changed = True
        if not changed:
            break
    negative = any(math.isfinite(dist[u]) and dist[u] + w < dist[v] - 1e-9 for u, v, w in edges)
    return PathResult(dist, pred, checks, passes, negative)


def dijkstra(graph: Graph, source: int) -> PathResult:
    """Textbook Dijkstra: a node is final once popped and is never updated again."""
    dist = [math.inf] * graph.n
    pred: list[int | None] = [None] * graph.n
    done = [False] * graph.n
    dist[source] = 0.0
    heap = [(0.0, source)]
    checks = 0
    while heap:
        d, u = heapq.heappop(heap)
        if done[u] or d > dist[u]:
            continue
        done[u] = True
        for v, w in graph.adj[u]:
            checks += 1
            if not done[v] and d + w < dist[v] - 1e-12:
                dist[v] = d + w
                pred[v] = u
                heapq.heappush(heap, (dist[v], v))
    return PathResult(dist, pred, checks)


# A real case where Dijkstra goes wrong, found by searching every 3- and
# 4-hour day with these round numbers (no 3-hour day fails). A 2 kWh
# battery that charges at 1 kW and only from solar, a steady 1 kW load at a
# flat Rs 34.53 a unit, 1 kW of spare solar in hour 1 and 5 kW in hour 2,
# none in hours 3 and 4. The best plan stores 1 kWh in each sunny hour and
# uses both after dark (Rs -32.52: export income only). Dijkstra reaches
# the last layers first along "export everything" paths, whose running
# costs are lower early on because exports earn money, and finalizes those
# nodes before the better paths arrive (Rs -6.12).
COUNTEREXAMPLE = {
    "slot_hours": 1.0,
    "solar_kw": [2.0, 6.0, 0.0, 0.0],
    "fixed_load_kw": [1.0, 1.0, 1.0, 1.0],
    "import_price": [34.53, 34.53, 34.53, 34.53],
    "export_credit": 8.13,
    "battery": {"capacity_kwh": 2.0, "usable_fraction": 1.0, "max_charge_kw": 1.0, "max_discharge_kw": 1.0},
}


def counterexample_problem() -> DayProblem:
    spec = COUNTEREXAMPLE
    battery = BatterySpec(
        capacity_kwh=spec["battery"]["capacity_kwh"],
        usable_fraction=spec["battery"]["usable_fraction"],
        charge_eff=1.0,
        discharge_eff=1.0,
        max_charge_kw=spec["battery"]["max_charge_kw"],
        max_discharge_kw=spec["battery"]["max_discharge_kw"],
        mode="hybrid",
        grid_charging=False,
        start_kwh=0.0,
    )
    return DayProblem(
        slot_hours=spec["slot_hours"],
        solar_kw=np.array(spec["solar_kw"]),
        fixed_load_kw=np.array(spec["fixed_load_kw"]),
        import_price=np.array(spec["import_price"]),
        export_credit=spec["export_credit"],
        export_allowed=True,
        battery=battery,
        backed_kw=np.array(spec["fixed_load_kw"]),
        shift_penalty=0.0,
    )


def dijkstra_counterexample() -> dict:
    """Run all three algorithms on the counterexample and say what happened."""
    layered = battery_graph(counterexample_problem(), levels=2)
    g, s, sink = layered.graph, layered.source, layered.sink
    dag = dag_shortest_paths(g, s)
    bf = bellman_ford(g, s)
    dj = dijkstra(g, s)
    shift = -min(w for _, _, w in g.edges)
    fixed = dijkstra(g.shifted(shift), s)
    edges_on_path = layered.slots + 1
    return {
        "graph": {
            "nodes": g.labels,
            "edges": [{"from": u, "to": v, "cost": round(w, 2)} for u, v, w in g.edges],
        },
        "source": s,
        "sink": sink,
        "dag": {"cost": dag.dist[sink], "path": [g.labels[i] for i in dag.path_to(sink)]},
        "bellman_ford": {"cost": bf.dist[sink], "path": [g.labels[i] for i in bf.path_to(sink)], "passes": bf.passes},
        "dijkstra": {"cost": dj.dist[sink], "path": [g.labels[i] for i in dj.path_to(sink)]},
        "dijkstra_shifted": {
            "shift": shift,
            "cost": fixed.dist[sink] - shift * edges_on_path,
            "path": [g.labels[i] for i in fixed.path_to(sink)],
        },
    }
