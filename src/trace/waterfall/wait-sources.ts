/**
 * Where a row's waits come from: each source names the stretches it holds the row for, in the order they claim a moment.
 */
import { ANSWER_PREFIX } from "../../project/project-vocabulary.ts";
import type { TraceEvent } from "../store.ts";
import { headsRun } from "./ci-waves.ts";
import { byTime, reviewIdOf } from "./pulls.ts";
import { normalize } from "./spans.ts";
import { duration, short, stamp } from "./time-text.ts";
import { type Context, type Cut, type Pull, type Span, type WaitSource } from "./waterfall-types.ts";

/**
 * The end of a span: its own, else (still open) the close, else the reading.
 * @param ctx the row's events and turns
 * @param ms the time the span ends, or `null` while it is open
 */
const endOf = (ctx: Context, ms: number | null | undefined) => ms ?? ctx.stop ?? ctx.now;

/**
 * Returns in the order they claim a moment: the recorded causes first, and a tool running last, so it names only what nothing else had
 * @param ctx the row's events and turns
 * @param reviewCuts the review rounds
 * @param now the time of the reading
 */
export function waitSources(ctx: Context, reviewCuts: Cut[], now: number): WaitSource[] {
  return [...deferralSources(ctx), ...holdSources(ctx), ...deliverySources(ctx), ...ctx.pulls.flatMap((pull) => queueSources(ctx, pull)),
    ...ctx.pulls.flatMap((pull) => ciSources(ctx, pull)), ...reviewSources(reviewCuts, now), ...ctx.pulls.flatMap((pull) => approvedDraftSource(ctx, pull)), ...toolSources(ctx)];
}

/**
 * A tool call running, one source per session, read from each turn's own `toolMs` (the store's measure of the stretch between the message that made the call and its result). That
 * stretch is in no turn's span: the span starts after the tool finished. It is placed ending where the turn's span begins, which is within the harness's few seconds of where it
 * ran (an attachment is stamped after the result), and a turn with no `toolMs` (an order before it, a store line from before the field) claims nothing: `null` is not 0 here either.
 * @param ctx the row's events and turns
 */
function toolSources(ctx: Context): WaitSource[] {
  return [...toolCallsBySession(ctx)].map(([session, turns]) => ({
    source: "tool", inferred: false, evidence: turns.map((turn) => turn.id), label: `tool running (${session}, ${turns.length} ${turns.length === 1 ? "call" : "calls"})`,
    spans: normalize(turns.map(toolSpanOf)),
  }));
}

function toolCallsBySession(ctx: Context): Map<string, TraceEvent[]> {
  const bySession: Map<string, TraceEvent[]> = new Map();
  for (const turn of ctx.turns) {
    if (typeof turn.toolMs !== "number" || typeof turn.wallClockMs !== "number") continue;
    bySession.set(turn.session, [...(bySession.get(turn.session) ?? []), turn]);
  }
  return bySession;
}

function toolSpanOf(turn: TraceEvent): Span {
  const spanStart = turn.at - (turn.wallClockMs as number);
  return ([spanStart - (turn.toolMs as number), spanStart] as Span);
}

/**
 * INFERRED: a draft APPROVED and not yet marked ready. Nothing records who it was waiting on, so it is named from three records and marked inferred: the review event, the ledger's
 * delivery of the order about the pull request (to whoever it went to), and that session's own turns in the gap. With no order recorded it says so rather than naming nobody.
 * @param ctx the row's events and turns
 * @param pull the pull request
 */
function approvedDraftSource(ctx: Context, pull: Pull): WaitSource[] {
  const approval = pull.reviews.find((review) => review.state === "APPROVED");
  if (!approval || !pull.ready || approval.at >= pull.ready.at) return [];
  const gap = ([approval.at, pull.ready.at] as Span);
  const orders = ctx.wakes.filter((wake) => wake.pr === pull.number && wake.at >= gap[0] && wake.at <= gap[1]);
  const sessions = [...new Set(orders.map((wake) => wake.session))];
  const turns = ctx.turns.filter((turn) => sessions.includes(turn.session) && turn.at >= gap[0] && turn.at <= gap[1]);
  return [{ source: "approved-draft", inferred: true, evidence: approvalEvidence({ approval, orders, sessions, turns }), spans: normalize([gap]),
    label: `approved draft #${pull.number} not yet marked ready${sessions.length > 0 ? `, waiting on ${sessions.join(", ")}` : ""}` }];
}

function approvalEvidence({ approval, orders, sessions, turns }: { approval: TraceEvent; orders: TraceEvent[]; sessions: string[]; turns: TraceEvent[]; }): string[] {
  return [`review ${reviewIdOf(approval)} APPROVED by ${approval.actor} at ${stamp(approval.at)} at head ${short(approval.headSha)}`,
    ...(orders.length === 0 ? ["no order about it in the ledger within the gap"] : orders.map((wake) => `order ${wake.causeKey} delivered to ${wake.session} at ${stamp(wake.at)}`)),
    ...sessions.map((session) => `${session}: ${turns.filter((turn) => turn.session === session).length} turns in the gap`)];
}

/**
 * A review round's own span is a record: it began and no review had yet been posted.
 * @param rounds the review rounds
 * @param now the time of the reading
 */
function reviewSources(rounds: Cut[], now: number): WaitSource[] {
  return rounds.map((round) => ({ source: "review", inferred: false, evidence: [], label: `review not yet posted (${round.label.replace(/ -> review$/, "")})`, spans: normalize([[round.from, round.to ?? now]]) }));
}

/**
 * One source per head: the stretch any of its check-runs was going.
 * @param ctx the row's events and turns
 * @param pull the pull request
 */
function ciSources(ctx: Context, pull: Pull): WaitSource[] {
  return headsRun(pull).map((sha) => {
    const runs = pull.ci.filter((run) => run.headSha === sha);
    const spans = normalize(runs.map((run) => ([run.startedAt ?? run.at, endOf(ctx, run.completedAt)] as Span)));
    return { source: "CI", inferred: false, evidence: runs.map((run) => run.id), label: `CI running at head ${short(sha)} (${runs.length} check-runs)`, spans };
  });
}

/**
 * Each queue entry (add to its exit, or to the merge) and each stretch ejected (an unmerged exit to the next entry).
 * @param ctx the row's events and turns
 * @param pull the pull request
 */
function queueSources(ctx: Context, pull: Pull): WaitSource[] {
  const exits = [...pull.removes, ...(pull.merged ? [pull.merged] : [])].sort(byTime);
  const sources: WaitSource[] = [];
  pull.adds.forEach((add, index) => {
    const exit = exits.find((event) => event.at >= add.at);
    sources.push(...queueStretchSources({ ctx, pull, add, index, exit, next: pull.adds[index + 1] }));
  });
  return sources;
}

function queueStretchSources({ ctx, pull, add, index, exit, next }: { ctx: Context; pull: Pull; add: TraceEvent; index: number; exit: TraceEvent | undefined; next: TraceEvent | undefined; }): WaitSource[] {
  const to = exit?.at ?? endOf(ctx, null);
  const entry: WaitSource = { source: "merge-queue", inferred: false, evidence: [add.id], label: `#${pull.number} in the merge queue (entry ${index + 1} of ${pull.adds.length})`, spans: normalize([[add.at, to]]) };
  if (exit?.kind === "removed_from_merge_queue" && exit.outcome === "unmerged" && next) {
    return [entry, { source: "merge-queue", inferred: false, evidence: [exit.id], label: `#${pull.number} ejected from the merge queue, awaiting re-entry`, spans: normalize([[exit.at, next.at]]) }];
  }
  return [entry];
}

/**
 * An order is delivered some time after `wake` typed it: that stretch is recorded (`deliveryLagMs`, delivery minus typing). One wait per addressee: a seat gets dozens, most under a second.
 * @param ctx the row's events and turns
 */
function deliverySources(ctx: Context): WaitSource[] {
  const late = ctx.wakes.filter((wake) => (wake.deliveryLagMs ?? 0) > 0);
  const lag = (wake: TraceEvent) => (wake.deliveryLagMs as number);
  return [...new Set(late.map((wake) => wake.session))].map((session) => {
    const own = late.filter((wake) => wake.session === session);
    return { source: "wake-ledger", inferred: false, evidence: own.map((wake) => wake.id), spans: normalize(own.map((wake) => ([wake.at - lag(wake), wake.at] as Span))),
      label: `${own.length} order${own.length === 1 ? "" : "s"} to ${session} delivered after being typed (longest ${duration(Math.max(...own.map(lag)))})` };
  });
}

/**
 * Each label put on and taken off: a hold or an order to a session. A label still on runs to the close or the reading.
 * @param ctx the row's events and turns
 */
function holdSources(ctx: Context): WaitSource[] {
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

/**
 * `event` put into `on` when it puts a label on, or `close`d against the event that did when it takes one off.
 * @param event the label event
 * @param on the labels put on and not yet taken off
 * @param close what to call when a label is taken off
 */
function pairLabelEvent(event: TraceEvent, on: Map<string, TraceEvent>, close: (put: TraceEvent, to: number) => void) {
  const key = `${event.row ?? ""}/${event.pr ?? ""}\t${event.name}`;
  const put = on.get(key);
  if (event.kind === "labeled" && !put) on.set(key, event);
  else if (event.kind === "unlabeled" && put) {
    close(put, event.at);
    on.delete(key);
  }
}

function deferralSources(ctx: Context): WaitSource[] {
  return ctx.events.filter((event) => event.kind === "deferral").map((event) => ({
    source: "deferral-log", inferred: false, evidence: [event.id], label: `order ${event.causeKey} deferred for busy ${event.session} (${event.how})`,
    spans: normalize([[event.startedAt ?? event.at, event.completedAt ?? event.at]]),
  }));
}
