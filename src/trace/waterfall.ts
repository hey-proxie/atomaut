/**
 * The waterfall of one row: the phases of its events as runs, the wall-clock each one has, and what the waits and the spend within them are.
 */
import { betweenRuns, partition, primaryAt, resolve, runOf } from "./waterfall/exclusive-time.ts";
import { BETWEEN, PHASES } from "./waterfall/phase-names.ts";
import { BUILDERS, without } from "./waterfall/phase-runs.ts";
import { contextOf } from "./waterfall/pulls.ts";
import { repeatsOf } from "./waterfall/repeats.ts";
import { classify, normalize, turnSpan } from "./waterfall/spans.ts";
import { waitSources } from "./waterfall/wait-sources.ts";
import { type Built, type Context, type Phase, type Repeat, type Resolved, type Run, type Span, type Spend, type Wait, type WaitSource, type Waterfall } from "./waterfall/waterfall-types.ts";
import type { TraceEvent } from "./store.ts";
export { BETWEEN, PHASES } from "./waterfall/phase-names.ts";
export { duration } from "./waterfall/time-text.ts";
export { lengthOf } from "./waterfall/spans.ts";
export { renderWaterfall } from "./waterfall/waterfall-text.ts";
export type { Cut, Phase, Repeat, Spend, Wait } from "./waterfall/waterfall-types.ts";

export const DEFINITIONS = [
  "WATERFALL (#3511): the eight phases of a row, from its events. spec: filed -> claimed. claim: claimed -> the claimant's first turn on it. build: that turn -> the pull request opened. verify: opened -> ready_for_review (a pull request opened ready, which has no such event, has a verify of nothing, said so only when `opened.draft` is false; with `draft` null or absent the store does not say whether it began as a draft). review: each push or ready -> the review that follows it (a ready mark on a head already reviewed starts none). CI: each head -> its last check-run completing, once per WAVE of checks (a check-run starting more than a minute after all the earlier ones finished starts a new wave, as the ready mark does; two overlapping runs of one name are two triggers of one wave). A head's time is its commit's date. queue: the first queue entry -> merged (an ejection is a repeat, not an end). merge: merged -> the row closed.",
  "A phase with a start and no end is OPEN and prints so, to the time of the reading, and is never printed as ended. One that started and was never ended before the pull request or row CLOSED is CUT at the close. A phase with no start record is `not held`, and one never reached is `not reached`, each with its reason.",
  "WORKING + WAITING + unexplained = the wall-clock of a run, exactly. WORKING is the union of the turns' spans (a turn's span is its `wallClockMs` before its end, inferred by the store; a turn with none adds tokens and dollars and no time). WAITING is a RECORD: a deferral span, a hold label, an order delivered after it was typed, a merge-queue entry, an ejection, CI running, a review not yet posted, a tool call running (the stretch before a turn that its own `toolMs` measures), each named. unexplained is a gap with no record, and is never WORKING.",
  "INFERRED (marked): a draft APPROVED and not yet marked ready is waiting on whoever the ledger's orders about it were delivered to; the review, those orders and that session's turns in the gap are named as the evidence.",
  "PHASES OVERLAP, so their wall-clocks add to more than the row's. EXCLUSIVE counts each moment once, in the latest-started phase running at it (time no phase covers is `between`), and the dollars and tokens of a turn are in the phase its END falls in, so both add up to the row's.",
  "DOLLARS are the store's own `costUsd` per turn; a turn with a `null` cost is counted UNPRICED, never as zero, and a phase with one is a floor.",
  "REPEATS, flagged in the phase they happened in, with their evidence: a second review at the same head (review), a re-queue at the same head (queue), a wake whose session and ledger key (without `@deferred`) were delivered before, a CI re-run at the same head: a later wave of checks (CI), and a compaction.",
];

/**
 * The waterfall of one row's events, read at `now`.
 * `input`: `events` as `eventsForRow` returns them (`gh_call`s are ignored)
 * Pure: it opens no file and calls no `gh`; `trace.ts` hands it the events and the time of the reading.
 * Phases overlap, so each moment is counted once, in the phase that began last, and the exclusive times add up to the whole, which `aggregate.ts` relies on.
 */
export function waterfall({ events, now }: { events: TraceEvent[]; now: number; }): Waterfall {
  const context = contextOf(events, now);
  const built = PHASES.map((phase) => ({ phase, ...BUILDERS[phase](context) }));
  const runs = built.flatMap((one) => one.runs).map((run) => resolve(run, now));
  const start = runs.length === 0 ? null : Math.min(...runs.map((run) => run.from));
  const end = runs.length === 0 ? null : Math.max(...runs.map((run) => run.end));
  const held = { working: normalize(context.turns.map(turnSpan)), sources: waitSources(context, runs.filter((run) => run.phase === "review"), now) };
  const { phases, between, repeats } = phasesOf({ ctx: context, built, runs, span: start === null || end === null ? null : [start, end], held });
  const whole = start === null || end === null ? { wallClockMs: 0, workingMs: 0, waits: [], unexplainedMs: 0 } : { wallClockMs: end - start, ...classify([start, end], held) };
  return { start, end, open: runs.some((run) => run.state === "open"), whole, phases, between, spend: spendOf(context.turns), repeats, rows: rowsOf(context.events) };
}

function phasesOf({ ctx, built, runs, span, held }: { ctx: Context; built: (Built & { phase: string; })[]; runs: Resolved[]; span: Span | null; held: { working: Span[]; sources: WaitSource[]; }; }) {
  const { exclusive, holes } = span === null ? { exclusive: new Map(), holes: [] } : partition(runs, span);
  const turnPhase = new Map(ctx.turns.map((turn) => [turn, primaryAt(runs, turn.at)?.phase ?? BETWEEN]));
  const turnsIn = (phase: string) => ctx.turns.filter((turn) => turnPhase.get(turn) === phase);
  const repeats = repeatsOf(ctx, runs);
  const phases = built.map((one) => phaseOf(one.phase, one, { runs: runs.filter((run) => run.phase === one.phase).map((run) => runOf(run, held)), exclusive: exclusive.get(one.phase) ?? 0, turns: turnsIn(one.phase), repeats }));
  const between = phaseOf(BETWEEN, without(""), { runs: betweenRuns(runs, holes, held), exclusive: exclusive.get(BETWEEN) ?? 0, turns: turnsIn(BETWEEN), repeats });
  return { phases, between, repeats };
}

function rowsOf(events: TraceEvent[]): number[] {
  return [...new Set(events.flatMap((event) => (typeof event.row === "number" ? [event.row] : [])))];
}

const emptySpend = (): Spend => ({ turns: 0, priced: 0, unpriced: 0, dollars: 0, tokens: 0 });

function spendOf(turns: TraceEvent[]): Spend & { bySession: Record<string, Spend>; } {
  let total = emptySpend();
  const bySession: Record<string, Spend> = {};
  for (const turn of turns) {
    total = withTurn(total, turn);
    bySession[turn.session] = withTurn(bySession[turn.session] ?? emptySpend(), turn);
  }
  return { ...total, bySession };
}

/** `spend` with `turn` counted in, by the store's own `costUsd`; a turn with none is unpriced and is NOT zero dollars. The caller's spend is not changed. PURE. */
function withTurn(spend: Spend, turn: TraceEvent): Spend {
  const tokens = turn.tokens;
  const counted = { ...spend, turns: spend.turns + 1, tokens: spend.tokens + (tokens ? tokens.input + tokens.output + tokens.cacheRead + tokens.cacheWrite5m + tokens.cacheWrite1h : 0) };
  if (typeof turn.costUsd === "number") return { ...counted, dollars: spend.dollars + turn.costUsd, priced: spend.priced + 1 };
  return { ...counted, unpriced: spend.unpriced + 1 };
}

function phaseOf(phase: string, built: Built, { runs, exclusive, turns, repeats }: { runs: Run[]; exclusive: number; turns: TraceEvent[]; repeats: Repeat[]; }): Phase {
  const states = new Set(runs.map((run) => run.state));
  const state = runs.length === 0 ? (built.why?.startsWith("not held") ? "not held" : "not reached" as "not reached" | "not held")
    : states.has("open") ? "open" : states.has("cut") ? "cut" : "ended";
  return {
    phase, state, why: runs.length === 0 ? built.why : null, runs, wallClockMs: runs.reduce((sum, run) => sum + run.wallClockMs, 0), exclusiveMs: exclusive,
    workingMs: runs.reduce((sum, run) => sum + run.workingMs, 0), waits: mergeWaits(runs), unexplainedMs: runs.reduce((sum, run) => sum + run.unexplainedMs, 0),
    spend: spendOf(turns), repeats: repeats.filter((repeat) => repeat.phase === phase),
  };
}

/**
 * Returns the same wait of several runs, once
 * @param runs the runs of one phase
 */
function mergeWaits(runs: Run[]): Wait[] {
  const merged: Map<string, Wait> = new Map();
  for (const wait of runs.flatMap((run) => run.waits)) addWait(wait, merged);
  return [...merged.values()].sort((a, b) => b.ms - a.ms);
}

function addWait(wait: Wait, merged: Map<string, Wait>) {
  const key = `${wait.source}\t${wait.label}`;
  const known = merged.get(key);
  if (known) known.ms += wait.ms;
  else merged.set(key, { ...wait });
}
