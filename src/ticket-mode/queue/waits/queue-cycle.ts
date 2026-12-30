// @ts-check
import { type Entry, find, type Queue, replace } from "../queue-entries-and-outcomes.ts";
import { logEvent, shortReason } from "../run-log.ts";
import type { BrokenBlocker, CycleDecision, CycleDecisionAt, CycleEdge, CycleRoundStart } from "./queue-cycle.types.ts";

/** Whether `entry` is the planner's round for a wait cycle. PURE. */
export const isCyclePlanner = (entry: Entry): boolean => entry.cycleRound !== undefined;

/**
 * Whether `decision` breaks one of `edges`: the planner may break a blocker relation of its cycle, and no other. PURE.
 * @param edges the blocker relations of the cycle
 * @param decision the planner's decision
 * @param decision.from the run that waits on the blocker
 * @param decision.blocker the blocker the run waits on
 */
export const doesBreakAnEdgeOf = (edges: readonly CycleEdge[], { from, blocker }: Pick<CycleDecision, "from" | "blocker">): boolean => edges.some((edge) => edge.from === from && edge.to === blocker);

/**
 * The cycle `id`, whose blocker relations are `edges`, goes to the planner (A11-497): the queued run of `seat` is replaced by the planner's round, a planning run on the model the ticket is planned with, which keeps the run it
 * replaced. A run that is not queued, or is already a cycle round, is left alone, so a cycle is asked about once. PURE.
 * A wait cycle of queued runs has nothing live the board can release, so the planner decides which blocker to break; the round moves no ticket, holds no files, waits for no plan paths, and may not complete, reroute or push.
 * @param queue the queue the seat is in
 * @param seat the seat of the queued run the round replaces
 * @param cycle the cycle's id, the board's sentence for it, and its blocker relations
 * @param cycle.id the cycle's id
 * @param cycle.sentence the board's sentence for the cycle
 * @param cycle.edges the blocker relations the planner may break
 * @param cycle.now the time, in ms, the round is queued at
 */
export function cycleRoundStarted(queue: Queue, seat: string, { id, sentence, edges, now }: CycleRoundStart): Queue {
  const entry = find(queue, seat);
  if (entry === undefined || entry.phase !== "queued" || isCyclePlanner(entry)) return queue;
  const { ticket, repos } = entry;
  const { model, effort } = entry.plan ?? entry.plannedWith ?? entry;
  const round: Entry = { ticket, repos, model, effort, plan: { model, effort }, cycleRound: { id, sentence, edges, before: entry }, phase: "queued", queuedAt: now };
  return logEvent(replace(queue, seat, () => round), seat, { at: now, body: { kind: "round", cause: "cycle-planner", reason: shortReason(id) } });
}

/**
 * `entry` with `blocker` among the blockers it no longer waits on, in place of an earlier break of the same blocker. PURE.
 * @param entry the run that waited on the blocker
 * @param broken the blocker the board no longer waits on
 */
const withBroken = (entry: Entry, broken: BrokenBlocker): Entry => ({ ...entry, brokenBlockers: [...(entry.brokenBlockers ?? []).filter(({ key }) => key !== broken.key), broken] });

/**
 * The planner's round for a wait cycle decided (A11-497): the seat goes back on the queue as the run it was, at the place it held, and the run the decision names no longer waits on the blocker it names. The log says each of
 * the two was queued again, once when they are one run. A run that is not a
 * cycle round is left alone, and so is a decision that breaks no blocker relation of the cycle. PURE.
 * The break is the board's own record, because the tracker's contract has no remove, and the tracker still lists the relation.
 * @param queue the queue the seat is in
 * @param seat the seat of the planner's round
 * @param options the planner's decision, and the time, in ms, it is made at
 * @param options.decision the planner's decision
 * @param options.now the time, in ms, the decision is made at
 */
export function cycleDecided(queue: Queue, seat: string, { decision, now }: CycleDecisionAt): Queue {
  const round = find(queue, seat)?.cycleRound;
  if (round === undefined || !doesBreakAnEdgeOf(round.edges, decision)) return queue;
  const restored = replace(queue, seat, () => round.before);
  const broken = replace(restored, decision.from, (entry) => withBroken(entry, { key: decision.blocker, reason: decision.reason, since: now }));
  const requeued = new Set([decision.from, seat]);
  let logged = broken;
  for (const key of requeued) logged = logEvent(logged, key, { at: now, body: { kind: "requeued", why: "cycle-broken" } });
  return logged;
}
