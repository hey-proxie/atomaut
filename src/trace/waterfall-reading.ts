/**
 * Split out of `src/trace/waterfall.ts` so both files stay within 500 lines (max-lines burndown).
 * Moved: BETWEEN, Context, Cut, DEFINITIONS, MINUTES_PER_HOUR, MS_PER_SECOND, OWN_PHASE, PHASES, Pull, Repeat, Resolved, Run, SECONDS_PER_MINUTE, SHORT_SHA, Span, Spend, Wait, WaitSource, addWait, attribute, ciSources, claimantStart, closeOf, compactions, deferralSources, duration, endOf, headAt, headsRun, holdSources, intersect, mergeWaits, minus, normalize, overlapOf, pairLabelEvent, partition, piecesLeft, primaryAt, pullOf, replacesSeen, reviewIdOf, reviewSources, short, toolSources, turnSpan, wasReady, waveEnd, withTurn. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { ANSWER_PREFIX } from "../project-vocabulary.ts";
import type { TraceEvent } from "./store.ts";

/** from and to, in ms */
export type Span = [number, number];

export type WaitSource = { source: string; label: string; inferred: boolean; evidence: string[]; spans: Span[] };

export type Wait = { source: string; label: string; inferred: boolean; evidence: string[]; ms: number };

/** a run before it is classified: `to` is `null` while it is open */
export type Cut = { phase: string; label: string; from: number; to: number | null; state: "ended" | "open" | "cut"; note?: string };

export type Spend = { turns: number; priced: number; unpriced: number; dollars: number; tokens: number };

export type Repeat = { kind: string; at: number; phase: string; summary: string; evidence: string[] };

export const PHASES = ["spec", "claim", "build", "verify", "review", "CI", "queue", "merge"];

/** The pseudo-phase for time and turns no phase covers. */
export const BETWEEN = "between";

export const MS_PER_SECOND = 1000;

const SECONDS_PER_MINUTE = 60;

const MINUTES_PER_HOUR = 60;

const SHORT_SHA = 7;

export const DEFINITIONS = [
  "WATERFALL (#3511): the eight phases of a row, from its events. spec: filed -> claimed. claim: claimed -> the claimant's first turn on it. build: that turn -> the pull request opened. verify: opened -> ready_for_review (a pull request opened ready, which has no such event, has a verify of nothing, said so only when `opened.draft` is false; with `draft` null or absent the store does not say whether it began as a draft). review: each push or ready -> the review that follows it (a ready mark on a head already reviewed starts none). CI: each head -> its last check-run completing, once per WAVE of checks (a check-run starting more than a minute after all the earlier ones finished starts a new wave, as the ready mark does; two overlapping runs of one name are two triggers of one wave). A head's time is its commit's date. queue: the first queue entry -> merged (an ejection is a repeat, not an end). merge: merged -> the row closed.",
  "A phase with a start and no end is OPEN and prints so, to the time of the reading, and is never printed as ended. One that started and was never ended before the pull request or row CLOSED is CUT at the close. A phase with no start record is `not held`, and one never reached is `not reached`, each with its reason.",
  "WORKING + WAITING + unexplained = the wall-clock of a run, exactly. WORKING is the union of the turns' spans (a turn's span is its `wallClockMs` before its end, inferred by the store; a turn with none adds tokens and dollars and no time). WAITING is a RECORD: a deferral span, a hold label, an order delivered after it was typed, a merge-queue entry, an ejection, CI running, a review not yet posted, a tool call running (the stretch before a turn that its own `toolMs` measures), each named. unexplained is a gap with no record, and is never WORKING.",
  "INFERRED (marked): a draft APPROVED and not yet marked ready is waiting on whoever the ledger's orders about it were delivered to; the review, those orders and that session's turns in the gap are named as the evidence.",
  "PHASES OVERLAP, so their wall-clocks add to more than the row's. EXCLUSIVE counts each moment once, in the latest-started phase running at it (time no phase covers is `between`), and the dollars and tokens of a turn are in the phase its END falls in, so both add up to the row's.",
  "DOLLARS are the store's own `costUsd` per turn; a turn with a `null` cost is counted UNPRICED, never as zero, and a phase with one is a floor.",
  "REPEATS, flagged in the phase they happened in, with their evidence: a second review at the same head (review), a re-queue at the same head (queue), a wake whose session and ledger key (without `@deferred`) were delivered before, a CI re-run at the same head: a later wave of checks (CI), and a compaction.",
];

export type Pull = { number: number; opened?: TraceEvent; ready?: TraceEvent; heads: TraceEvent[]; reviews: TraceEvent[]; ci: TraceEvent[]; adds: TraceEvent[]; removes: TraceEvent[];
  merged?: TraceEvent; closed?: TraceEvent };

export type Context = { events: TraceEvent[]; turns: TraceEvent[]; wakes: TraceEvent[]; now: number; stop: number | null; filed?: TraceEvent; claim?: TraceEvent;
  pulls: Pull[]; rowClosed: TraceEvent[] };

export function duration(ms: number) {
  const seconds = Math.round(ms / MS_PER_SECOND);
  if (seconds === 0 && ms > 0) return "<1s";
  const minutes = Math.floor(seconds / SECONDS_PER_MINUTE);
  const pad = (n: number) => String(n).padStart(2, "0");
  if (minutes === 0) return `${seconds}s`;
  if (minutes < MINUTES_PER_HOUR) return `${minutes}m${pad(seconds % SECONDS_PER_MINUTE)}s`;
  return `${Math.floor(minutes / MINUTES_PER_HOUR)}h${pad(minutes % MINUTES_PER_HOUR)}m${pad(seconds % SECONDS_PER_MINUTE)}s`;
}

/** The claimant's first turn on the row at or after the claim, and when it began: not before the claim (a claim made inside the turn begins the turn's work, not the wait). */
export function claimantStart(ctx: Context) {
  const claim = ctx.claim;
  if (!claim?.claimant) return null;
  const first = ctx.turns.find((turn) => turn.session === claim.claimant && turn.at >= claim.at);
  return first ? { turn: first, began: Math.max(claim.at, turnSpan(first)[0]) } : null;
}

/** The span of one turn: its wall-clock before its end, or nothing when the store has none. */
export const turnSpan = (turn: TraceEvent): Span => [turn.at - Math.max(0, turn.wallClockMs ?? 0), turn.at];

/** Whether the pull request got as far as a queue entry or a merge, which a draft cannot. */
export const wasReady = (pull: Pull) => pull.adds.length > 0 || pull.merged !== undefined;

/** When the wave's last check-run completed, or `null` while one is still going. */
export const waveEnd = (wave: TraceEvent[]): number | null => (wave.some((run) => run.completedAt === null || run.completedAt === undefined) ? null : Math.max(...wave.map((run) => (run.completedAt as number))));

/** `last`: the last merge of the row, which is the one that closes it */
export function closeOf(ctx: Context, pull: Pull, { last }: { last: boolean; }) {
  const merged = (pull.merged as TraceEvent);
  const rowClose = last ? ctx.rowClosed.find((event) => event.at >= merged.at) : undefined;
  return rowClose ?? (pull.closed && pull.closed.at >= merged.at ? pull.closed : undefined);
}

/** The review's own id, which is in the event id (`gh:<repo>#<n>:reviewed:<id>:<sha>`). */
export const reviewIdOf = (review: TraceEvent) => /:reviewed:(\d+):/.exec(review.id)?.[1] ?? review.id;

/** a run with its end settled: an open one ends at the reading */
export type Resolved = Cut & { end: number };

/** The phase each kind of repeat belongs to by its nature; one that happens whenever (a wake, a compaction) is in whichever phase was running. */
export const OWN_PHASE = { "second review at the same head": "review", "re-queue at the same head": "queue", "CI re-run at the same head": "CI" };

export type Run = { phase: string; label: string; from: number; to: number | null; end: number; state: "ended" | "open" | "cut"; note?: string; wallClockMs: number;
  workingMs: number; waits: Wait[]; unexplainedMs: number };

/**
 * Everything one pull request's events say, in the order the waterfall needs them. A check-run is in the store once per STATUS it was seen in, so a run seen going and seen done is
 * one run: the copy with a completion wins.
 * `events`: the github events of this pull request, in time order
 */
export function pullOf(number: number, events: TraceEvent[]): Pull {
  const of = (kind: string) => events.filter((event) => event.kind === kind);
  const runs: Map<string, TraceEvent> = new Map();
  for (const run of of("ci_run")) {
    const key = `${run.headSha}\t${run.name}\t${run.startedAt}`;
    if (replacesSeen(runs.get(key), run)) runs.set(key, run);
  }
  return {
    number, opened: of("opened")[0], ready: of("ready_for_review")[0], heads: of("head_moved"), reviews: of("reviewed"), adds: of("added_to_merge_queue"),
    removes: of("removed_from_merge_queue"), ci: [...runs.values()].sort((a, b) => (a.startedAt ?? a.at) - (b.startedAt ?? b.at)), merged: of("merged")[0], closed: of("closed")[0],
  };
}

/**
 * Whether `run` replaces what the map holds for its key: nothing is held for it yet, or the run has completed
 * and so is the one to keep of a run seen twice. PURE.
 * @param held the run the map holds for this key, when it holds one
 * @param run the run just read
 * @returns whether the run replaces what is held
 */
function replacesSeen(held: TraceEvent | undefined, run: TraceEvent): boolean {
  return held === undefined || (run.completedAt !== null && run.completedAt !== undefined);
}

/**
 * A tool call running, one source per session, read from each turn's own `toolMs` (the store's measure of the stretch between the message that made the call and its result). That
 * stretch is in no turn's span: the span starts after the tool finished. It is placed ending where the turn's span begins, which is within the harness's few seconds of where it
 * ran (an attachment is stamped after the result), and a turn with no `toolMs` (an order before it, a store line from before the field) claims nothing: `null` is not 0 here either.
 */
export function toolSources(ctx: Context): WaitSource[] {
  const bySession: Map<string, TraceEvent[]> = new Map();
  for (const turn of ctx.turns) {
    if (typeof turn.toolMs !== "number" || typeof turn.wallClockMs !== "number") continue;
    bySession.set(turn.session, [...(bySession.get(turn.session) ?? []), turn]);
  }
  return [...bySession].map(([session, turns]) => ({
    source: "tool", inferred: false, evidence: turns.map((turn) => turn.id), label: `tool running (${session}, ${turns.length} ${turns.length === 1 ? "call" : "calls"})`,
    spans: normalize(turns.map((turn) => {
      const spanStart = turn.at - (turn.wallClockMs as number);
      return ([spanStart - (turn.toolMs as number), spanStart] as Span);
    })),
  }));
}

/** A review round's own span is a record: it began and no review had yet been posted. */
export function reviewSources(rounds: Cut[], now: number): WaitSource[] {
  return rounds.map((round) => ({ source: "review", inferred: false, evidence: [], label: `review not yet posted (${round.label.replace(/ -> review$/, "")})`, spans: normalize([[round.from, round.to ?? now]]) }));
}

/** One source per head: the stretch any of its check-runs was going. */
export function ciSources(ctx: Context, pull: Pull): WaitSource[] {
  return headsRun(pull).map((sha) => {
    const runs = pull.ci.filter((run) => run.headSha === sha);
    const spans = normalize(runs.map((run) => ([run.startedAt ?? run.at, endOf(ctx, run.completedAt)] as Span)));
    return { source: "CI", inferred: false, evidence: runs.map((run) => run.id), label: `CI running at head ${short(sha)} (${runs.length} check-runs)`, spans };
  });
}

export const short = (sha: string | undefined) => (sha ?? "?").slice(0, SHORT_SHA);

/** The heads a pull request's CI ran at, first run first. */
export const headsRun = (pull: Pull): string[] => [...new Set(pull.ci.flatMap((run) => (run.headSha ? [run.headSha] : [])))];

/** Each label put on and taken off: a hold or an order to a session. A label still on runs to the close or the reading. */
export function holdSources(ctx: Context): WaitSource[] {
  const on: Map<string, TraceEvent> = new Map();
  const held: WaitSource[] = [];
  const close = (put: TraceEvent, to: number) => {
    const name = put.name ?? "";
    const target = name.startsWith(ANSWER_PREFIX) ? `waiting on ${name.slice(ANSWER_PREFIX.length)}` : "held";
    held.push({ source: "label", inferred: false, evidence: [put.id], label: `label ${name} (${target}; put on by ${put.actor})`, spans: normalize([[put.at, to]]) });
  };
  for (const event of ctx.events.filter((e) => e.source === "github" && (e.kind === "labeled" || e.kind === "unlabeled") && e.name)) pairLabelEvent(event, on, close);
  for (const put of on.values()) close(put, endOf(ctx, null));
  return held.filter((source) => source.spans.length > 0);
}

/** The end of a span: its own, else (still open) the close, else the reading. */
export const endOf = (ctx: Context, ms: number | null | undefined) => ms ?? ctx.stop ?? ctx.now;

/** `event` put into `on` when it puts a label on, or `close`d against the event that did when it takes one off. */
function pairLabelEvent(event: TraceEvent, on: Map<string, TraceEvent>, close: (put: TraceEvent, to: number) => void) {
  const key = `${event.row ?? ""}/${event.pr ?? ""}\t${event.name}`;
  const put = on.get(key);
  if (event.kind === "labeled" && !put) on.set(key, event);
  else if (event.kind === "unlabeled" && put) {
    close(put, event.at);
    on.delete(key);
  }
}

export function deferralSources(ctx: Context): WaitSource[] {
  return ctx.events.filter((event) => event.kind === "deferral").map((event) => ({
    source: "deferral-log", inferred: false, evidence: [event.id], label: `order ${event.causeKey} deferred for busy ${event.session} (${event.how})`,
    spans: normalize([[event.startedAt ?? event.at, event.completedAt ?? event.at]]),
  }));
}

/**
 * Cut `[start, end]` at every boundary and give each piece to the phase that began last of those running over it, or to `between`.
 * Returns the wall-clock each phase has to itself, and the stretches no phase covers
 */
export function partition(runs: Resolved[], span: Span): { exclusive: Map<string, number>; holes: Span[]; } {
  const points = [...new Set([span[0], span[1], ...runs.flatMap((run) => [run.from, run.end])].filter((at) => at >= span[0] && at <= span[1]))].sort((a, b) => a - b);
  const exclusive: Map<string, number> = new Map();
  const holes: Span[] = [];
  for (let pointIndex = 0; pointIndex + 1 < points.length; pointIndex += 1) attribute([points[pointIndex], points[pointIndex + 1]], runs, { exclusive, holes });
  return { exclusive, holes: normalize(holes) };
}

/** Sorted, overlapping and touching spans joined, empty ones dropped. */
export function normalize(spans: Span[]): Span[] {
  const joined: Span[] = [];
  for (const [from, to] of spans.filter(([a, b]) => b > a).sort((a, b) => a[0] - b[0] || a[1] - b[1])) {
    const last = joined.at(-1);
    if (last && from <= last[1]) last[1] = Math.max(last[1], to);
    else joined.push([from, to]);
  }
  return joined;
}

/** The stretch from `from` to `to` added to the phase of `runs` that has it, in `exclusive`, or to `holes` when none does. */
function attribute([from, to]: Span, runs: Resolved[], { exclusive, holes }: { exclusive: Map<string, number>; holes: Span[]; }) {
  const owner = primaryAt(runs.filter((run) => run.end > run.from), from);
  exclusive.set(owner?.phase ?? BETWEEN, (exclusive.get(owner?.phase ?? BETWEEN) ?? 0) + (to - from));
  if (!owner) holes.push([from, to]);
}

/** The run that began last of those running at `at` (`from <= at < end`, or an empty one at `at`), or `null`. */
export function primaryAt(runs: Resolved[], at: number) {
  const running = runs.filter((run) => run.from <= at && (at < run.end || (run.from === run.end && at === run.end)));
  return running.sort((a, b) => b.from - a.from || PHASES.indexOf(b.phase) - PHASES.indexOf(a.phase))[0] ?? null;
}

export function compactions(ctx: Context): Omit<Repeat, "phase">[] {
  return ctx.events.filter((event) => event.kind === "compaction").map((event) => ({ kind: "compaction", at: event.at, summary: `${event.session} compacted its window`, evidence: [event.id] }));
}

/** `at`: the head the pull request had at a time: the latest push, review or check-run seen by then */
export function headAt(pull: Pull, at: number): string | null {
  const seen = [...pull.heads.map((e) => ({ at: e.at, sha: e.headSha })), ...pull.reviews.map((e) => ({ at: e.at, sha: e.headSha })), ...pull.ci.map((e) => ({ at: e.startedAt ?? e.at, sha: e.headSha }))]
    .filter((entry) => entry.sha && entry.at <= at).sort((a, b) => a.at - b.at);
  return seen.at(-1)?.sha ?? null;
}

/** The parts of `spans` that are not in `cuts`. Both are normalized. */
export function minus(spans: Span[], cuts: Span[]): Span[] {
  return spans.flatMap((span) => piecesLeft(span, cuts));
}

function piecesLeft([start, to]: Span, cuts: Span[]): Span[] {
  const left: Span[] = [];
  let from = start;
  for (const [cutFrom, cutTo] of cuts) {
    if (cutFrom > from && cutFrom < to && cutTo > from) left.push([from, cutFrom]);
    if (cutFrom < to) from = Math.max(from, cutTo);
  }
  if (from < to) left.push([from, to]);
  return left;
}

/** The parts of `left` that are in `right`. Both are normalized. */
export function intersect(left: Span[], right: Span[]): Span[] {
  const both: Span[] = [];
  let leftIndex = 0;
  let rightIndex = 0;
  while (leftIndex < left.length && rightIndex < right.length) {
    both.push(...overlapOf(left[leftIndex], right[rightIndex]));
    if (left[leftIndex][1] < right[rightIndex][1]) leftIndex += 1;
    else rightIndex += 1;
  }
  return both;
}

function overlapOf(one: Span, other: Span): Span[] {
  const from = Math.max(one[0], other[0]);
  const to = Math.min(one[1], other[1]);
  return to > from ? [[from, to]] : [];
}

/** `spend` with `turn` counted in, by the store's own `costUsd`; a turn with none is unpriced and is NOT zero dollars. The caller's spend is not changed. PURE. */
export function withTurn(spend: Spend, turn: TraceEvent): Spend {
  const tokens = turn.tokens;
  const counted = { ...spend, turns: spend.turns + 1, tokens: spend.tokens + (tokens ? tokens.input + tokens.output + tokens.cacheRead + tokens.cacheWrite5m + tokens.cacheWrite1h : 0) };
  if (typeof turn.costUsd === "number") return { ...counted, dollars: spend.dollars + turn.costUsd, priced: spend.priced + 1 };
  return { ...counted, unpriced: spend.unpriced + 1 };
}

/** Returns the same wait of several runs, once */
export function mergeWaits(runs: Run[]): Wait[] {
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
