/**
 * The figures over the rows the filters keep: the model's nodes, edges and loops, and what the whole window holds.
 */
import { compareCodeUnits } from "../../../lib/code-unit-order.ts";
import type { mergedRows } from "../../../readings/wakes-per-row.ts";
import { nearestRank, weekStart } from "../../aggregate/tallies.ts";
import type { TraceEvent } from "../../store.ts";
import type { Edge, ModelParts, RowRef, Tally } from "./across-rows.types.ts";
import { LOOPS, NOT_HELD_PHASES, PHASES } from "./phases.ts";
import type { RowPath } from "./row-path.types.ts";

const MEDIAN = 50;
const median = (values: number[]): number | null => nearestRank(values, MEDIAN);

export function modelOf({ window, filter, population, chosen, index, rows }: ModelParts) {
  return {
    window, filter, rows: rows.map(summaryOf), population: populationOf(population, index.wakes),
    nodes: nodesOf(rows), edges: edgesOf(rows), loops: foldLoops(rows),
    wakes: chosen.reduce((sum, entry) => sum + (index.wakes.get(entry.row) ?? []).length, 0),
    unread: rows.filter((row) => row.steps.length < 2).length,
  };
}

function summaryOf({ row, repo, mergedAt, steps, held, totalDollars, totalFloor }: RowPath) {
  return { row, repo, mergedAt, steps: steps.length, held, totalDollars, totalFloor };
}

function populationOf(population: ReturnType<typeof mergedRows>, wakes: Map<number, TraceEvent[]>) {
  return { rows: population.length, repos: tally(population.map((entry) => entry.repo)), weeks: tally(population.map((entry) => weekStart(entry.mergedAt))), causes: causesOf(population, wakes) };
}

function foldLoops(rows: RowPath[]) {
  return LOOPS.map((loop) => {
    const found = rows.map((row) => ({ held: row.held, loop: row.loops[loop.id] })).filter((entry) => entry.loop.count > 0);
    const count = found.reduce((sum, entry) => sum + entry.loop.count, 0);
    const priced = found.filter((entry) => entry.held || loop.id === "compaction");
    return { ...loop, count, rows: found.length, dollars: priced.reduce((sum, entry) => sum + entry.loop.dollars, 0), priced: priced.length,
      floor: found.some((entry) => entry.loop.floor || !(entry.held || loop.id === "compaction")) };
  });
}

/**
 * The steps between phases over `rows`, each counted once per row that took it: a row enters a phase once, so its consecutive pairs are all different.
 */
function edgesOf(rows: RowPath[]): Edge[] {
  const counts: Map<string, number> = new Map();
  for (const row of rows) {
    for (const [at, step] of row.steps.slice(1).entries()) {
      const key = `${row.steps[at].phase}>${step.phase}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  return [...counts].map(([key, count]) => ({ from: key.split(">", 1)[0], to: key.split(">", 2)[1], rows: count })).toSorted((a, b) => b.rows - a.rows || a.from.localeCompare(b.from) || a.to.localeCompare(b.to));
}

function nodesOf(rows: RowPath[]) {
  return PHASES.map((phase) => {
    const visits = rows.flatMap((row) => row.visits.filter((visit) => visit.phase === phase.id));
    const spends = visits.flatMap((visit) => (visit.spend ? [visit.spend] : []));
    return {
      id: phase.id, label: phase.label, held: !NOT_HELD_PHASES.has(phase.id), rows: visits.length,
      medianWaitMs: median(visits.flatMap((visit) => (visit.waitMs === null ? [] : [visit.waitMs]))),
      medianDollars: median(spends.map((spend) => spend.dollars)), floor: spends.some((spend) => spend.floor), priced: spends.length,
    };
  });
}

/** What `values` holds across the unfiltered window, so a reader knows what to ask for. */
function tally<T extends string | number>(values: T[]): Tally<T>[] {
  const counts = new Map<T, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  const sizes = (left: Tally<T>, right: Tally<T>) => (typeof left.value === "number" && typeof right.value === "number" ? left.value - right.value : compareCodeUnits(String(left.value), String(right.value)));
  return [...counts].map(([value, rows]) => ({ value, rows })).toSorted(sizes);
}

/** The causes the window's rows were woken by, from `population` and `wakes`, each counted once per row. A wake with no cause cannot be asked for with `--cause`, so it is not listed. */
function causesOf(population: RowRef[], wakes: Map<number, TraceEvent[]>) {
  const causes = population.flatMap((entry) => [...new Set((wakes.get(entry.row) ?? []).flatMap((wake) => (typeof wake.cause === "string" ? [wake.cause] : [])))]);
  return tally(causes);
}
