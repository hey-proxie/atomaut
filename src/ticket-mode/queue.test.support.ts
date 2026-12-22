/**
 * Split out of `src/ticket-mode/queue.test.ts` so the test file and its support stay within 500 lines (max-lines burndown).
 * Moved: AFTER_MERGE_TICKET, ANSWERED, FIRST_STEP_PR, GREEN_HEAD, HOUR, MINUTE, ON_PR, SECOND_STEP_PR, STEP_PATHS, batched, choice, endedWith, entryOfA, filed, keys, mergedPartial, mergedWithChecks, noteOfA, parkedOn, planChoice, pr, queuedA, readA, readyToMerge, request, runningA, ticket, waitingOnShell, workingA.
 */
// @ts-check

import { enqueue, recordMove, type Queue } from "./queue/queue-entries-and-outcomes.ts";
import {
  finish, markRunning, markStarting, park, noteWorking, watchWorking, recordPullStates,
} from "./queue/queue-transitions.ts";
import { emptyQueue } from "./queue.ts";
import type { Ticket } from "./source.ts";

export const ticket = (key: string) => ({ key, title: key, description: "", url: "", branch: key.toLowerCase(), status: "Backlog", statusOrder: 0, team: "NBF", project: null, priority: 0 }) as Ticket;

export const choice = { model: "opus", effort: "high" };

export const keys = (queue: Queue) => queue.entries.map((e) => e.ticket.key);

export /** Ticket A queued on a two-slot queue, not started. */
const queuedA = () => enqueue(emptyQueue(2), [ticket("A")], choice, 1);

export /** Ticket A started on a one-slot queue, running on worker w1 in pane w1:p1. */
const runningA = () => markRunning(markStarting(enqueue(emptyQueue(1), [ticket("A")], choice, 0), "A", 1), "A", "w1", "w1:p1");

export /** Ticket A running on w1, with a working note, "the roll is still running", kept at 50 and set at 1000. */
const workingA = () => noteWorking(runningA(), "A", "the roll is still running", 50, 1000);

export const planChoice = { model: "opus", effort: "max" };

export const batched = { choice: planChoice, batch: true };

export const pr = { repo: "app", url: "https://github.com/x/app/pull/1" };

export /** The head the watch read as ready to merge (A11-179): approved at it, no required check red or running. */
const GREEN_HEAD = { head: "h1", approved: true, review: "approved", red: [], pending: [] } as const;

export const readyToMerge = (fields: Record<string, unknown> = {}) => endedWith({ kind: "reviewed", prs: [pr] }, { review: [pr], pullStates: { [pr.url]: "open" }, pullHeads: { [pr.url]: GREEN_HEAD }, ...fields });

export /** A queue whose one run, A, ended with `outcome` after a worker in session `s1`. */
function endedWith(outcome: Parameters<typeof finish>[2], fields: Record<string, unknown> = {}): Queue {
  const queue = markRunning(markStarting(enqueue(emptyQueue(3), [ticket("A"), ticket("B")], choice, 1), "A", 2), "A", "w1", "w1:p1");
  const ended = finish(queue, "A", outcome, 3, { tokens: { input: 1, output: 2 }, session: "s1" });
  return { ...ended, entries: ended.entries.map((e) => (e.ticket.key === "A" ? { ...e, ...fields } : e)) };
}

export const entryOfA = (queue: Queue) => queue.entries.find((e) => e.ticket.key === "A")!;

export /** A conflict on the pull request `pr` at a base that is new to the run (A11-374). */
const ON_PR = { [pr.url]: { base: "base-1" } };

export /** A run, A, parked on `outcome` with its workspace open, after a review round that resumed session `s1` and holds the pull request `pr`. */
function parkedOn(outcome: Parameters<typeof park>[2], fields: Record<string, unknown> = {}): Queue {
  const queue = markRunning(markStarting(enqueue(emptyQueue(3), [ticket("A"), ticket("B")], choice, 1), "A", 2), "A", "w1", "w1:p1");
  const parked = park(queue, "A", outcome, 3, { session: "s1" });
  return { ...parked, entries: parked.entries.map((e) => (e.ticket.key === "A" ? { ...e, review: [pr], pullStates: { [pr.url]: "open" }, ...fields } : e)) };
}

export /** A run that wrote `working` naming the shell it waits on, and its note. */
const waitingOnShell = () => noteWorking(runningA(), "A", "the check is running", 50, 1000, { waitingOn: "background shell b5005kl0z (npm run check:changed)" });

export const noteOfA = (q: Queue) => q.entries[0].working;

export const readA = (q: Queue, now: number, background: "live" | "none" | "over" | null) => watchWorking(q, "A", "idle", now, 30 * 60_000, background);

export const MINUTE = 60_000;

export const HOUR = 60 * MINUTE;

export const request = { id: "w1", request: "Show the requests a person made", mode: "quick" as const, placement: "auto" as const, form: {} };

export /** A ticket the run filed, as the board holds it once the tracker has read it back (A11-135). */
const filed = (key: string) => ({ key, url: `https://linear.app/x/${key}`, inPick: true });

export const ANSWERED = { [pr.url]: { head: "h1", step: "round" as const } };

export const FIRST_STEP_PR = "https://github.com/a11ign/agent-org/pull/1811";

export const SECOND_STEP_PR = "https://github.com/a11ign/agent-org/pull/1812";

export /** Ticket A, planned and run: a worker on a session ended on a partial pull request that merged, with its plan paths, a state move and an earlier step. */
const mergedPartial = (partial: string, over: Partial<Queue["entries"][number]> = {}) => {
  let queue = finish(markRunning(markStarting(enqueue(emptyQueue(1), [ticket("A")], choice, 0), "A", 1), "A", "w1", "w1:p1"), "A", { kind: "ready-pr", prs: [{ repo: "agent-org", url: FIRST_STEP_PR }], partial }, 9);
  queue = recordPullStates(recordMove(queue, "A", { from: "Todo", to: "In Progress" }), new Map([["A", { [FIRST_STEP_PR]: "merged" as const }]]));
  // The merged pull request's body was read and declared nothing that overrules the outcome (A11-181): the run's partial is acted on as the worker wrote it.
  return { ...queue, entries: queue.entries.map((e) => ({ ...e, session: "session-1", planned: true, paths: ["atomaut:src/a.ts"], plannedRepo: "agent-org", projectRepo: "agent-org", declared: { kind: "none" as const, urls: [FIRST_STEP_PR] }, ...over })) };
};

export // A11-175: the paths each step section of the plan lists are recorded with the plan's paths, and travel with them to the next step and through a round.
const STEP_PATHS = { "1": ["atomaut:src/a.ts"], "2": ["atomaut:src/b/"] };

export const AFTER_MERGE_TICKET = { ...ticket("A"), description: "## Done-when\n\n### Before merge\n\n- a test\n\n### After merge (who runs it)\n\n- the laptop run. The chairman, after merge." };

export /** Ticket A, whose description has an After-merge line, ended on a ready pull request that merged. */
const mergedWithChecks = (over: Partial<Queue["entries"][number]> = {}): Queue => {
  const queue = finish(markRunning(markStarting(enqueue(emptyQueue(1), [AFTER_MERGE_TICKET], choice, 0), "A", 1), "A", "w1", "w1:p1"), "A", { kind: "ready-pr", prs: [{ repo: "agent-org", url: FIRST_STEP_PR }] }, 9);
  return { ...recordPullStates(queue, new Map([["A", { [FIRST_STEP_PR]: "merged" as const }]])), entries: recordPullStates(queue, new Map([["A", { [FIRST_STEP_PR]: "merged" as const }]])).entries.map((e) => ({ ...e, ...over })) };
};
