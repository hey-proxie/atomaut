// @ts-check
/**
 * The comment on a wait cycle: what the board released and lifted, and what is left of the cycle for the planner or a person.
 */

import { cycleSentence } from "../../../board-view/waits/wait-cycles.ts";
import type { WaitCycle, WaitEdge } from "../../../board-view/waits/wait-cycles.types.ts";
import { waitersOn } from "../../../board-view/waits-on.ts";
import { find } from "../../../queue/queue-entries-and-outcomes.ts";
import type { PoolContext } from "../../pool-context.types.ts";
import { askPlanner, canAskPlanner } from "../../standoff/pool-cycle.ts";
import type { Notice, Pass } from "../pool-wait-cycles.types.ts";
import { awaitedWords } from "../wait-relations.ts";
import type { Left, LeftParts, NoticeParts, Outcome } from "./cycle-notice.types.ts";

/**
 * What the board did about a cycle by lifting the holds above: each holder that waits on the ticket it holds files against, and the ticket that starts on them.
 * @param lifted the holds the board lifted
 */
const liftedWords = (lifted: readonly WaitEdge[]): string =>
  `The board lifts ${lifted.map(({ from, to }) => `${to}'s hold on ${from}`).join(" and ")}, since ${lifted.length === 1 ? "that run waits" : "those runs wait"} on the ticket${lifted.length === 1 ? "" : "s"} held back, so ${lifted.map(({ from }) => from).join(" and ")} ${lifted.length === 1 ? "is" : "are"} not held by those files.`;

/** What the comment says of a cycle of blockers alone that went to the planner (A11-497), in a round on `seat`. */
const plannerAsked = (seat: string): string =>
  `The board asked the planner to break it: a planner round on ${seat} names the one blocker relation the board stops waiting on, and the run it frees starts.`;

/**
 * The notice for a cycle the pass judged: what it released, what it lifted, and what is left of it.
 * @param context the pool's context
 * @param cycle the wait cycle
 * @param pass what the pass found and did
 */
export function noticeOfCycle(context: PoolContext, cycle: WaitCycle, pass: Pass): Notice {
  const outcome: Outcome = { released: pass.released, remains: pass.after.some(({ id }) => id === cycle.id) };
  const lifted = liftedHolds(context, cycle);
  const left = leftOf(context, { cycle, outcome, lifted });
  const seat = left === "planner" ? askPlanner(context, cycle, cycleSentence(cycle)) : null;
  return noticeOf(context, { cycle, outcome, left, lifted, seat });
}

/**
 * The comment for a cycle: its sentence, then what the board did, what it asked the planner, or what a person must.
 * @param context the pool's context
 * @param parts what the comment is of
 * @param parts.cycle the wait cycle the comment is for
 * @param parts.outcome what the pass did about the cycle
 * @param parts.outcome.released the keys of the runs it released
 * @param parts.left whether nothing, a planner's round or a person is left to break the cycle
 * @param parts.lifted the holds the board lifted
 * @param parts.seat the seat of the planner's round, or null when none was asked
 */
function noticeOf(context: PoolContext, parts: NoticeParts): Notice {
  const { cycle, outcome: { released }, left, lifted, seat } = parts;
  const did = releasedWords(context, new Set(cycle.keys.filter((key) => released.has(key))));
  const unbroken = left === "planner" && seat !== null ? plannerAsked(seat) : (left === "none" ? null : personMust(cycle));
  const tail = [did.length === 0 ? null : `The board ${did.join(", and ")}.`, lifted.length === 0 ? null : liftedWords(lifted), unbroken].filter((part) => part !== null);
  return { id: cycle.id, on: cycle.keys[0], body: [cycleSentence(cycle), ...tail].join(" ") };
}

/**
 * What a person must do about a cycle the board cannot break: remove a blocker relation where the cycle has one (only on a machine with no planner to ask), else end one of its waits or narrow a plan.
 * @param cycle the cycle the board cannot break
 */
function personMust(cycle: WaitCycle): string {
  const blockers = cycle.edges.filter(({ kind }) => kind === "blocked-by");
  if (blockers.length > 0) return `The board cannot break it: a person must remove one blocker relation in the tracker (${blockers.map(({ from, to }) => `${to} blocks ${from}`).join("; ")}).`;
  return "The board cannot break it: a person must end one of these waits or narrow one of the plans so their files do not overlap.";
}

/**
 * What the board did about the members of a cycle, as the comment says it: each run it released and the tickets it was queued behind.
 * @param context the pool's context
 * @param released the keys of the released runs of the cycle
 */
function releasedWords(context: PoolContext, released: ReadonlySet<string>): string[] {
  return [...released].toSorted((a, b) => (a < b ? -1 : Number(a > b))).map((key) => {
    const stopped = find(context.store.get(), key)?.stoppedForBlocker;
    const behind = stopped?.keys ?? [];
    const done = stopped?.pullWaits === undefined ? `${behind.length === 1 ? "that ticket is" : "those tickets are"} done` : awaitedWords(stopped);
    return `released ${key}'s run and queued it behind ${behind.join(", ")}; it resumes its own session once ${done}`;
  });
}

/**
 * What is left of `cycle` after the pass, once the holds the overlap exemption lifts (`lifted`) are dropped from it.
 * @param context the pool's context
 * @param parts what is judged
 * @param parts.cycle the wait cycle
 * @param parts.outcome what the pass did about the cycle
 * @param parts.outcome.remains whether the cycle is still there after the pass
 * @param parts.lifted the holds the overlap exemption lifts
 */
function leftOf(context: PoolContext, parts: LeftParts): Left {
  const { cycle, outcome: { remains }, lifted } = parts;
  const left = cycle.edges.filter((edge) => !lifted.includes(edge));
  if (!remains || !isLooping(left)) return "none";
  return left.every(({ kind }) => kind === "blocked-by") && canAskPlanner(context) ? "planner" : "person";
}

/** Whether `edges` still make a loop: no wait among them ends where nothing waits, or starts where nothing is waited for. Edges are dropped from the ends inward until none is left, or only a loop. */
function isLooping(edges: readonly WaitEdge[]): boolean {
  let left = edges;
  for (let before = -1; before !== left.length;) {
    before = left.length;
    left = left.filter(({ from, to }) => left.some((edge) => edge.from === to) && left.some((edge) => edge.to === from));
  }
  return left.length > 0;
}

/**
 * The files edges of a cycle that the overlap hold already lifts: the run that holds the files waits on the ticket it holds them against, directly or through the tickets in between, so that ticket starts on them and
 * the cycle is broken by the queue itself.
 * @param context the pool's context
 * @param cycle the wait cycle whose edges are read
 */
function liftedHolds(context: PoolContext, cycle: WaitCycle): WaitEdge[] {
  const entries = context.store.get().entries;
  return cycle.edges.filter(({ kind, from, to }) => kind === "files" && waitersOn(from, entries).has(to));
}
