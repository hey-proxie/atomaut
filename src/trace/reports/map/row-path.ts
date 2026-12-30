/**
 * One merged row's way through the phases: its steps, the wait and dollars in each, and the loops it went round.
 */
import type { TraceEvent } from "../../store.ts";
import { costOf } from "../../store.ts";
import { NOT_HELD_PHASES, PHASES } from "./phases.ts";
import type { CommitTimes, EntryTimesInput, Loop, LoopInput, RowPath, RowPathInput, Spend, Step, TimeOf } from "./row-path.types.ts";

/**
 * One row, from `entry`, `keys` and `index`: its steps, the dollars and wait in each, and the loops it went round.
 */
export function rowPath({ entry, keys, index }: RowPathInput): RowPath {
  const prEvents = (keys.rowPrs.get(entry.row) ?? []).flatMap((key) => index.ofPr.get(key) ?? []).toSorted((a, b) => a.at - b.at);
  const own = index.ofRow.get(entry.row) ?? [];
  const turns = index.turns.get(entry.row) ?? [];
  const steps = stepsOf(entryTimes({ entry, own, prEvents }));
  const isHeld = turns.length > 0;
  const visits = visitsOf(steps, turns);
  const total = spendOf(turns);
  return { ...entry, steps, visits, held: isHeld, totalDollars: isHeld ? total.dollars : null, totalFloor: total.floor,
    loops: loopsOf({ prEvents, turns, compactions: index.compactions.get(entry.row) ?? [], bySession: index.bySession }) };
}

function visitsOf(steps: Step[], turns: TraceEvent[]) {
  return steps.map((step, at) => {
    const next = steps[at + 1];
    return { phase: step.phase, waitMs: next ? next.at - step.at : null, spend: next && turns.length > 0 ? spendBetween(turns, step.at, next.at) : null };
  });
}

/**
 * The time each phase the store holds an event for was first entered, from `entry` (its merge), `own` and `prEvents`.
 */
function entryTimes({ entry, own, prEvents }: EntryTimesInput): Record<string, number | undefined> {
  const opened = earliest(prEvents, "opened");
  return {
    filed: earliest(own, "filed"), claimed: earliest(own, "claimed"), ...commitTimes(prEvents, opened), pr: opened, review: earliest(prEvents, "reviewed"),
    ci: earliest(prEvents, "ci_run", (event) => event.startedAt ?? event.at), queue: earliest(prEvents, "added_to_merge_queue"), merged: entry.mergedAt,
  };
}

function commitTimes(prEvents: TraceEvent[], opened: number | undefined): CommitTimes {
  if (opened === undefined) return {};
  const before = prEvents.filter((event) => event.kind === "head_moved" && event.at <= opened).map((event) => event.at);
  return before.length === 0 ? {} : { build: Math.min(...before), verify: Math.max(...before) };
}

function earliest(events: TraceEvent[], kind: string, timeOf: TimeOf = (event) => event.at): number | undefined {
  const times = events.filter((event) => event.kind === kind).map(timeOf);
  return times.length === 0 ? undefined : Math.min(...times);
}

/** The steps of `times` in the order of their times; a tie keeps the order of the ten. */
function stepsOf(times: Record<string, number | undefined>): Step[] {
  const held = PHASES.filter((phase) => !NOT_HELD_PHASES.has(phase.id) && times[phase.id] !== undefined);
  return held.map((phase) => ({ phase: phase.id, at: times[phase.id] as number })).toSorted((a, b) => a.at - b.at);
}

/**
 * Each loop the row went round, from `prEvents`, `turns`, `compactions` and `bySession`, with its dollars from the row's turns. A row with no turn in the store has loops that are counted and not priced.
 */
function loopsOf({ prEvents, turns, compactions, bySession }: LoopInput): Record<string, Loop> {
  const isHeld = turns.length > 0;
  const priced = (windows: [number, number][]) => loopOf(windows.map(([from, to]) => (isHeld ? spendBetween(turns, from, to) : { dollars: 0, floor: true })));
  return {
    review: priced(reviewLoops(prEvents)), queue: priced(queueLoops(prEvents)),
    compaction: loopOf(compactions.map((compaction) => compactionSpend(compaction, bySession.get(compaction.session) ?? []))),
  };
}

/** The input side of the first turn of `sessionTurns` the session took after `compaction`: what re-reading the window cost. A subagent's turn is its own context, not the session re-reading its window, so it is skipped (as `aggregate` does). */
function compactionSpend(compaction: TraceEvent, sessionTurns: TraceEvent[]): Spend {
  const next = sessionTurns.find((turn) => !turn.sidechain && turn.at > compaction.at && turn.tokens);
  const cost = next?.tokens ? costOf(next.model, { ...next.tokens, output: 0 }) : null;
  return { dollars: cost ?? 0, floor: cost === null };
}

/** The windows in `prEvents` from an exit that did not merge to the next entry. */
function queueLoops(prEvents: TraceEvent[]): [number, number][] {
  const entries = prEvents.filter((event) => event.kind === "added_to_merge_queue").map((event) => event.at);
  const ejects = prEvents.filter((event) => event.kind === "removed_from_merge_queue" && event.outcome === "unmerged").map((event) => event.at);
  return ejects.flatMap((eject) => {
    const later = entries.filter((time) => time >= eject);
    return later.length === 0 ? [] : [[eject, Math.min(...later)] as [number, number]];
  });
}

/** The windows in `prEvents` between a review and the next one. */
function reviewLoops(prEvents: TraceEvent[]): [number, number][] {
  const times = prEvents.filter((event) => event.kind === "reviewed").map((event) => event.at).toSorted((a, b) => a - b);
  return times.slice(1).map((time, index) => [times[index], time]);
}

const spendOf = (turns: TraceEvent[]): Spend => spendBetween(turns, -Infinity, Infinity);

/** The priced dollars of `turns` at or after `from` and before `to`. */
function spendBetween(turns: TraceEvent[], from: number, to: number): Spend {
  let dollars = 0;
  let isFloor = false;
  const inWindow = turns.filter((candidate) => candidate.at >= from && candidate.at < to);
  for (const turn of inWindow) {
    if (typeof turn.costUsd === "number") dollars += turn.costUsd;
    else isFloor = true;
  }
  return { dollars, floor: isFloor };
}

const loopOf = (spends: Spend[]): Loop => ({ count: spends.length, dollars: spends.reduce((sum, spend) => sum + spend.dollars, 0), floor: spends.some((spend) => spend.floor) });
