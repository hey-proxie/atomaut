// @ts-check
import type { TicketResult } from "../readings/run-eval.ts";
import type { KnownCell, NumberCell, Pair, ScorePredicate, Scores } from "./compare.types.ts";
import type { StoredRun } from "./store.types.ts";
import { COLUMNS, layOut } from "./table.ts";

/**
 * A signed change, `+0.11` or `-2`, with `digits` decimals. PURE.
 * @param change the change between two numbers
 * @param digits how many decimals it shows
 */
const signed = (change: number, digits: number): string => `${change >= 0 ? "+" : ""}${change.toFixed(digits)}`;

const testsWord = (tests: boolean | null): string => (tests === null ? "?" : (tests ? "pass" : "fail"));

const sum = (values: readonly number[]): number => values.reduce((total, value) => total + value, 0);
const mean = (values: readonly number[]): number | null => (values.length === 0 ? null : sum(values) / values.length);

/**
 * The comparison of `before` and `after`, two stored runs of one set: who they are, a row per ticket both have and the totals, then the tickets only one has. PURE.
 * @param before the run that is A
 * @param after the run that is B
 */
export function compareTable(before: StoredRun, after: StoredRun): string {
  const afterOf = new Map(after.results.map((result) => [result.entry.ticket, result]));
  const shared = before.results.filter(({ entry }) => afterOf.has(entry.ticket));
  const pairs: Pair[] = shared.map((result) => ({ ticket: result.entry.ticket, a: result.scores, b: (afterOf.get(result.entry.ticket) as TicketResult).scores }));
  const table = layOut([[...COLUMNS], ...pairs.map(({ ticket, a, b }) => ticketCells(ticket, a, b)), totalCells(pairs)]);
  const unshared = onlyOneRunNotes(before, after, afterOf);
  return [`worker eval of ${before.set}, A → B`, runLine("A", before), runLine("B", after), "", ...table, ...(unshared.length === 0 ? [] : ["", ...unshared])].join("\n") + "\n";
}

function onlyOneRunNotes(before: StoredRun, after: StoredRun, afterOf: ReadonlyMap<string, TicketResult>): string[] {
  const onlyIn = (run: StoredRun, other: ReadonlyMap<string, unknown>) => run.results.map(({ entry }) => entry.ticket).filter((ticket) => !other.has(ticket));
  const onlyBefore = onlyIn(before, afterOf);
  const onlyAfter = onlyIn(after, new Map(before.results.map((result) => [result.entry.ticket, result])));
  return [
    ...(onlyBefore.length === 0 ? [] : [`only in A, not in the totals: ${onlyBefore.join(", ")}`]),
    ...(onlyAfter.length === 0 ? [] : [`only in B, not in the totals: ${onlyAfter.join(", ")}`]),
  ];
}

/**
 * How a run is named in the header: its sha's start, its key, model and effort, and what makes it not a plain run. PURE.
 * @param label the run's letter, A or B
 * @param run the stored run to name
 */
function runLine(label: string, run: StoredRun): string {
  const key = run.key === null ? "" : ` with ${run.key.name} ${run.key.on ? "on" : "off"}`;
  const marks = [run.dirty ? "uncommitted changes" : null, run.stopped === null ? null : `stopped by the token cap after ${run.stopped.ran} of ${run.stopped.of} tickets`].filter((mark) => mark !== null);
  return `${label}: ${run.sha.slice(0, 7)}${key} (${run.model}, effort ${run.effort}, finished ${new Date(run.at).toISOString()})${marks.length === 0 ? "" : `, ${marks.join(", ")}`}`;
}

/**
 * Whether a ticket's tests pass.
 * @param scores the ticket's scores
 */
const isPassed = (scores: Scores): boolean => scores.tests === true;

/**
 * Whether a ticket's verdict is convinced.
 * @param scores the ticket's scores
 */
const isConvinced = (scores: Scores): boolean => scores.verdict === "convinced";

/**
 * The totals row over the shared tickets: passes and convinced verdicts of all, similarity and tokens over the tickets known on both sides, files outside and wall time. PURE.
 * Only the tickets both runs have are totalled, so a run the token cap stopped early is not scored as worse for the tickets it never started.
 * @param pairs the tickets both runs have
 */
function totalCells(pairs: readonly Pair[]): string[] {
  const count = (side: "a" | "b", isCounted: ScorePredicate) => pairs.filter((pair) => isCounted(pair[side])).length;
  const seconds = (side: "a" | "b") => Math.round(sum(pairs.map((pair) => pair[side].wallMs)) / 1000);
  return ["total", `${numberCell({ before: count("a", isPassed), after: count("b", isPassed) })} of ${pairs.length}`, `${numberCell({ before: count("a", isConvinced), after: count("b", isConvinced) })} convinced`,
    knownCell({ pairs, score: ({ similarity }) => similarity, total: mean, digits: 2 }), numberCell({ before: sum(pairs.map(({ a }) => a.outside.length)), after: sum(pairs.map(({ b }) => b.outside.length)) }),
    knownCell({ pairs, score: ({ tokens }) => tokens, total: sum }), numberCell({ before: seconds("a"), after: seconds("b"), unit: "s" })];
}

/**
 * `before → after (change)` of two numbers, `?` for an unknown and no change when either is unknown. PURE.
 * @param cell the numbers and how they show
 * @param cell.before the number in A, or null when unknown
 * @param cell.after the number in B, or null when unknown
 * @param cell.digits how many decimals it shows
 * @param cell.unit the unit written after each number
 */
export function numberCell(cell: NumberCell): string {
  const { before, after, digits = 0, unit = "" } = cell;
  const shown = (value: number | null) => (value === null ? "?" : `${value.toFixed(digits)}${unit}`);
  const change = before === null || after === null ? "" : ` (${signed(after - before, digits)}${unit})`;
  return `${shown(before)} → ${shown(after)}${change}`;
}

/**
 * `before → after (change)` of a score totalled over the pairs where it is known on both sides, so an unknown on one side never reads as a change; how many pairs were left out is
 * said after it. PURE.
 * @param options the tickets and how their scores are read and totalled
 * @param options.pairs the tickets both runs have
 * @param options.score reads one score from a side's scores, or null when unknown
 * @param options.total adds the known values up, or means them
 * @param options.digits how many decimals it shows
 */
function knownCell(options: KnownCell): string {
  const { pairs, score, total, digits = 0 } = options;
  const known = pairs.filter(({ a, b }) => score(a) !== null && score(b) !== null);
  const left = pairs.length - known.length;
  const cell = numberCell({ before: total(known.map(({ a }) => score(a) as number)), after: total(known.map(({ b }) => score(b) as number)), digits });
  return left === 0 ? cell : `${cell} (${left} unknown left out)`;
}

/**
 * The cells of one ticket both runs have. PURE.
 * @param ticket the ticket's name
 * @param before the ticket's scores in A
 * @param after the ticket's scores in B
 */
function ticketCells(ticket: string, before: Scores, after: Scores): string[] {
  return [ticket, `${testsWord(before.tests)} → ${testsWord(after.tests)}`, `${before.verdict ?? "?"} → ${after.verdict ?? "?"}`,
    numberCell({ before: before.similarity, after: after.similarity, digits: 2 }), numberCell({ before: before.outside.length, after: after.outside.length }), numberCell({ before: before.tokens, after: after.tokens }),
    numberCell({ before: Math.round(before.wallMs / 1000), after: Math.round(after.wallMs / 1000), unit: "s" })];
}
