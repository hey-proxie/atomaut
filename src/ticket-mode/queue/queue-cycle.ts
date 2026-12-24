// @ts-check
import { find, replace, type Entry, type Queue } from "./queue-entries-and-outcomes.ts";
import { logEvent, shortReason } from "./run-log.ts";

/** One blocker relation of a cycle: `from` is blocked by `to`. */
export type CycleEdge = Readonly<{ from: string; to: string }>;

/**
 * Set on the run that is the planner's round for a wait cycle (A11-497): the cycle's id, the board's sentence for it, its blocker relations, which are the only ones the planner may break, and the queued run the round replaced (`before`), which goes back on
 * the queue as it was once the planner has decided. Dropped when the round is decided.
 */
export type CycleRound = Readonly<{ id: string; sentence: string; edges: readonly CycleEdge[]; before: Omit<Entry, "cycleRound"> }>;

/** A blocker the board no longer waits on (A11-497): the planner broke the wait cycle it was part of here, for `reason`, at `since`. The tracker still lists it. `by` is "decision" (HEY-248) when a person's decision ended the wait the board recorded as it stopped the run. */
export type BrokenBlocker = Readonly<{ key: string; reason: string; since: number; by?: "decision" }>;

/** What the planner decided about a wait cycle (A11-497): the run `from` no longer waits on its blocker `blocker`, for `reason`. */
export type CycleDecision = Readonly<{ from: string; blocker: string; reason: string }>;

/** Whether `entry` is the planner's round for a wait cycle. PURE. */
export const isCyclePlanner = (entry: Entry): boolean => entry.cycleRound !== undefined;

/**
 * Whether `decision` breaks one of `edges`: the planner may break a blocker relation of its cycle, and no other. PURE.
 * @param edges the blocker relations of the cycle
 * @param decision the planner's decision
 * @param decision.from the run that waits on the blocker
 * @param decision.blocker the blocker the run waits on
 */
export const breaksAnEdgeOf = (edges: readonly CycleEdge[], { from, blocker }: Pick<CycleDecision, "from" | "blocker">): boolean => edges.some((edge) => edge.from === from && edge.to === blocker);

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
export function cycleRoundStarted(queue: Queue, seat: string, { id, sentence, edges, now }: Pick<CycleRound, "id" | "sentence" | "edges"> & { now: number }): Queue {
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
 * The planner's round for a wait cycle decided (A11-497): the seat goes back on the queue as the run it was, at the place it held, and the run the decision names no longer waits on the blocker it names. A run that is not a
 * cycle round is left alone, and so is a decision that breaks no blocker relation of the cycle. PURE.
 * The break is the board's own record, because the tracker's contract has no remove, and the tracker still lists the relation.
 * @param queue the queue the seat is in
 * @param seat the seat of the planner's round
 * @param options the planner's decision, and the time, in ms, it is made at
 * @param options.decision the planner's decision
 * @param options.now the time, in ms, the decision is made at
 */
export function cycleDecided(queue: Queue, seat: string, { decision, now }: { decision: CycleDecision; now: number }): Queue {
  const round = find(queue, seat)?.cycleRound;
  if (round === undefined || !breaksAnEdgeOf(round.edges, decision)) return queue;
  const restored = replace(queue, seat, () => round.before);
  const broken = replace(restored, decision.from, (entry) => withBroken(entry, { key: decision.blocker, reason: decision.reason, since: now }));
  return logEvent(broken, decision.from, { at: now, body: { kind: "requeued", why: "cycle-broken" } });
}
