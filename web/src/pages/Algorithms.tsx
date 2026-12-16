import { useEffect, useState } from "react";
import { api } from "../api";
import { BenchChart, DataTable, Legend, usePalette } from "../components/charts";
import { Card, ErrorBox, Loading } from "../components/ui";
import { fixed, num, rs } from "../lib";
import type { AlgorithmsDemo } from "../types";

const TOPICS: { topic: string; where: string; detail: string }[] = [
  { topic: "Greedy", where: "Fast day plan", detail: "Cheapest slots first for each flexible appliance; a segment tree with lazy updates keeps the power headroom so each check is O(log T)." },
  { topic: "Dynamic programming", where: "Battery and slab guard", detail: "Battery charge levels over the day (min-plus, O(T·L²) from a known start); a covering knapsack for the cheapest cut-backs that stay under a slab." },
  { topic: "Linear programming", where: "LP relaxation", detail: "Our own two-phase simplex (Dantzig's rule, switching to Bland's against cycling) and HiGHS; dual values give the price of one more unit each hour." },
  { topic: "Integer programming", where: "Exact plan (default)", detail: "Run-in-one-go appliances and minimum run times need whole-number choices: MILP with HiGHS, and our own branch and bound with SOS1 branching." },
  { topic: "Graphs, shortest paths", where: "Battery as a graph", detail: "Charge levels over time form a layered graph with negative export edges, where Dijkstra fails; DAG order and Bellman-Ford don't." },
  { topic: "String matching", where: "Search and tariff admin", detail: "KMP finds tariff rows in an SRO's text in O(n+m); edit distance matches misspelt or Roman Urdu appliance names." },
  { topic: "Sorting", where: "Greedy order", detail: "Merge sort of slots by price, O(n log n), checked against Python's sort." },
  { topic: "NP-completeness", where: "Why exact planning is hard", detail: "PARTITION reduces to fitting one-go appliances under a power limit, so planning is NP-hard; the pseudo-polynomial DP solves small cases." },
];

function LayeredGraph({ demo }: { demo: AlgorithmsDemo["dijkstra"] }) {
  const pal = usePalette();
  const nodes = demo.graph.nodes.map((label) => {
    const m = /^t(\d+) ([\d.]+) kWh$/.exec(label);
    return m ? { label, layer: Number(m[1]), level: Number(m[2]) } : { label, layer: -1, level: -1 };
  });
  const layers = Math.max(...nodes.map((n) => n.layer)) + 1;
  const levels = [...new Set(nodes.filter((n) => n.layer >= 0).map((n) => n.level))].sort((a, b) => a - b);
  const W = 560;
  const H = 220;
  const colW = (W - 120) / layers;
  const rowH = (H - 60) / Math.max(1, levels.length - 1);
  const pos = nodes.map((n) =>
    n.layer >= 0 ? { x: 50 + n.layer * colW, y: 30 + (levels.length - 1 - levels.indexOf(n.level)) * rowH } : { x: W - 40, y: 30 + ((levels.length - 1) * rowH) / 2 },
  );
  const index = new Map(demo.graph.nodes.map((label, i) => [label, i]));
  const pathEdges = (path: string[]) => path.slice(1).map((label, i) => [index.get(path[i])!, index.get(label)!] as const);
  const best = pathEdges(demo.bellman_ford.path);
  const greedy = pathEdges(demo.dijkstra.path);
  const blue = pal.series[0];
  const orange = pal.series[1];
  return (
    <div className="stack-sm">
      <Legend
        items={[
          { label: `Cheapest path, Bellman-Ford and DAG order: ${rs(demo.bellman_ford.cost, 2)}`, color: blue, kind: "line" },
          { label: `Dijkstra's answer: ${rs(demo.dijkstra.cost, 2)}`, color: orange, kind: "dash" },
        ]}
      />
      <div style={{ overflowX: "auto" }}>
        <svg viewBox={`0 0 ${W} ${H}`} width="100%" style={{ minWidth: 420, maxWidth: W }} role="img" aria-label="Battery levels over five hours as a layered graph, with the cheapest path and Dijkstra's path">
          {demo.graph.edges.map((e, i) => (
            <line key={i} x1={pos[e.from].x} y1={pos[e.from].y} x2={pos[e.to].x} y2={pos[e.to].y} stroke={pal.grid} strokeWidth={1.5}>
              <title>{`${demo.graph.nodes[e.from]} → ${demo.graph.nodes[e.to]}: Rs ${fixed(e.cost, 2)}`}</title>
            </line>
          ))}
          {best.map(([a, b], i) => (
            <line key={`b${i}`} x1={pos[a].x} y1={pos[a].y} x2={pos[b].x} y2={pos[b].y} stroke={blue} strokeWidth={3} strokeLinecap="round" />
          ))}
          {greedy.map(([a, b], i) => (
            <line key={`g${i}`} x1={pos[a].x} y1={pos[a].y} x2={pos[b].x} y2={pos[b].y} stroke={orange} strokeWidth={3} strokeDasharray="6 5" strokeLinecap="round" />
          ))}
          {nodes.map((n, i) => (
            <g key={n.label}>
              <circle cx={pos[i].x} cy={pos[i].y} r={6} fill={pal.surface} stroke={pal.ink2} strokeWidth={2}>
                <title>{n.label}</title>
              </circle>
            </g>
          ))}
          {Array.from({ length: layers }, (_, t) => (
            <text key={t} x={50 + t * colW} y={H - 6} textAnchor="middle" fontSize={11} fill={pal.ink2}>
              hour {t}
            </text>
          ))}
          {levels.map((level, k) => (
            <text key={level} x={10} y={30 + (levels.length - 1 - k) * rowH + 4} fontSize={11} fill={pal.ink2}>
              {fixed(level, 0)}
            </text>
          ))}
          <text x={W - 40} y={30 + ((levels.length - 1) * rowH) / 2 - 12} textAnchor="middle" fontSize={11} fill={pal.ink2}>
            end
          </text>
        </svg>
      </div>
      <p className="small muted">kWh in the battery (left) at each hour. Edge costs are rupees; selling spare solar makes some negative. Hover an edge for its cost.</p>
    </div>
  );
}

function PartitionDemo({ demo }: { demo: AlgorithmsDemo["partition"] }) {
  const pal = usePalette();
  const first = new Set(demo.slot_1 ?? []);
  const slots = [demo.numbers.map((n, i) => ({ n, i })).filter((x) => first.has(x.i)), demo.numbers.map((n, i) => ({ n, i })).filter((x) => !first.has(x.i))];
  const W = 420;
  const scale = 300 / (demo.limit_kw * 1.15);
  return (
    <div className="stack-sm">
      <svg viewBox={`0 0 ${W} 110`} width="100%" style={{ maxWidth: W }} role="img" aria-label="Two time slots, each filled to the power limit">
        {slots.map((items, s) => {
          let x = 70;
          return (
            <g key={s}>
              <text x={0} y={s * 50 + 30} fontSize={12} fill={pal.ink2}>
                Slot {s + 1}
              </text>
              {items.map(({ n, i }, k) => {
                const w = n * scale;
                const rect = (
                  <g key={i}>
                    <rect x={x} y={s * 50 + 14} width={Math.max(1, w - 2)} height={24} rx={k === items.length - 1 ? 4 : 0} fill={pal.series[0]} />
                    <text x={x + (w - 2) / 2} y={s * 50 + 30} textAnchor="middle" fontSize={11} fill="#ffffff">
                      {n} kW
                    </text>
                  </g>
                );
                x += w;
                return rect;
              })}
            </g>
          );
        })}
        <line x1={70 + demo.limit_kw * scale} x2={70 + demo.limit_kw * scale} y1={6} y2={100} stroke={pal.ink} strokeDasharray="3 3" />
        <text x={70 + demo.limit_kw * scale + 4} y={104} fontSize={11} fill={pal.ink2}>
          limit {demo.limit_kw} kW
        </text>
      </svg>
      <p className="small">
        Appliances of {demo.numbers.join(", ")} kW, each running one hour in one go, under a {demo.limit_kw} kW limit over two hours: a plan exists exactly when the
        numbers split into two equal halves. The planner {demo.fits ? "found one" : "found none"}; the subset-sum DP agrees
        {demo.dp ? ` (${demo.dp.map((i) => demo.numbers[i]).join(" + ")} = ${demo.limit_kw})` : ""}.
      </p>
    </div>
  );
}

export default function Algorithms() {
  const [demo, setDemo] = useState<AlgorithmsDemo | null>(null);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => {
    api.algorithms().then(setDemo, setError);
  }, []);
  return (
    <div className="stack">
      <div className="page-head">
        <h1>How it works</h1>
        <p className="muted">The algorithms behind the plan, each measured on this project's own problems.</p>
      </div>
      <Card title="Course topics, and where they are used">
        <DataTable
          maxHeight={800}
          columns={[
            { key: "topic", label: "Topic" },
            { key: "where", label: "Used for" },
            { key: "detail", label: "How" },
          ]}
          rows={TOPICS}
        />
      </Card>
      {Boolean(error) && <ErrorBox error={error} />}
      {!demo && !error && <Loading text="Loading results…" />}
      {demo && (
        <>
          <Card title="When Dijkstra gets it wrong" subtitle="Battery charge over five hours as a graph. Exporting solar earns money, so some edges cost less than nothing.">
            <LayeredGraph demo={demo.dijkstra} />
            <p className="small" style={{ marginTop: 8 }}>
              Dijkstra settles a node for good the first time it is reached, which is only safe when no edge is negative. Here it returns {rs(demo.dijkstra.dijkstra.cost, 2)}{" "}
              against the true {rs(demo.dijkstra.bellman_ford.cost, 2)} (Bellman-Ford, {demo.dijkstra.bellman_ford.passes} passes; DAG order gives the same). Adding{" "}
              {rs(demo.dijkstra.dijkstra_shifted.shift, 2)} to every edge works here, because every path has the same number of edges: then Dijkstra finds{" "}
              {rs(demo.dijkstra.dijkstra_shifted.cost, 2)}.
            </p>
          </Card>
          <Card title="Greedy versus dynamic programming" subtitle="Picking cut-backs that save at least the units needed, for the least comfort.">
            <DataTable
              columns={[
                { key: "name", label: "Cut-back" },
                { key: "units", label: "Units saved", num: true },
                { key: "comfort", label: "Comfort points", num: true },
                { key: "ratio", label: "Units per point", num: true, format: (v) => fixed(v as number, 2) },
                { key: "picked", label: "Picked by" },
              ]}
              rows={demo.cover.units.map((u, i) => ({
                name: `Cut-back ${String.fromCharCode(65 + i)}`,
                units: u,
                comfort: demo.cover.comfort[i],
                ratio: u / demo.cover.comfort[i],
                picked: [demo.cover.greedy_choice.includes(i) ? "greedy" : "", demo.cover.dp_choice.includes(i) ? "DP" : ""].filter(Boolean).join(", "),
              }))}
            />
            <p className="small" style={{ marginTop: 8 }}>
              Needing {demo.cover.need} units, the best ratio first takes A and then still needs one more: {demo.cover.greedy} points. The DP over (cut-backs × units) finds{" "}
              {demo.cover.optimal} points.
            </p>
          </Card>
          <Card title="Why exact planning is hard" subtitle="A reduction from PARTITION, a known NP-complete problem.">
            <PartitionDemo demo={demo.partition} />
          </Card>
          {demo.benchmarks ? (
            <>
              <div className="page-head" style={{ marginTop: 8 }}>
                <h2>Measured running times</h2>
                <p className="muted small">
                  Median of repeated runs on {demo.benchmarks.machine}, {demo.benchmarks.generated.slice(0, 10)}. On log-log axes the slope estimates the exponent: a slope of 2
                  means doubling the input takes four times as long. Where only the time is on a log scale, the growth per step is shown instead.
                </p>
              </div>
              <div className="grid-2">
                {demo.benchmarks.experiments.map((e) => (
                  <BenchChart key={e.id} experiment={e} />
                ))}
              </div>
              <p className="footnote">Regenerate with: python -m bijli.benchmarks ({num(demo.benchmarks.experiments.reduce((s, e) => s + e.seconds, 0), 0)} s).</p>
            </>
          ) : (
            <Card title="Measured running times">
              <p className="muted">No benchmark results yet. Run python -m bijli.benchmarks.</p>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
