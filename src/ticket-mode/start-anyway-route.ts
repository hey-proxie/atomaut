// @ts-check
/** module: a Start anyway that says why (HEY-297): the reason is recorded in the ticket's Decisions, and then the run starts past its overlap */
import { type DecisionDeps, decisionRoute, type DecisionWritten, recordDecision } from "./decision-route.ts";
import { START_ANYWAY_MARK } from "./decisions-change.ts";
import { ANSWER_CHARS } from "./pool-answer.ts";
import { decisionLanded } from "./pool-decisions-change.ts";
import type { Entry, Queue } from "./queue/queue-entries-and-outcomes.ts";
import { heldOverlap, startAnyway } from "./queue/queue-transitions.ts";

/** What the route needs beside the tracker: the queue as it is now, and the board's own override of a queued run's overlap. */
export type StartAnywayDeps = DecisionDeps & Readonly<{ queue: () => Queue; start: (key: string) => Promise<void> }>;

/** What a recorded Start anyway answers: the heading the reason stands under, and the run it was started past, or null when nothing held it any more once the reason was written, so it starts on its own. */
export type StartedAnyway = Readonly<{ heading: string; past: string | null }>;

type Override = NonNullable<Entry["overlapOverride"]>;

/** Whether the request writes a ticket's Decisions on a person's behalf: the `decision` route, and a `start-anyway` (the path's `verb`) whose `body` gives a reason. PURE. */
export const writesDecisions = (verb: string, body: Readonly<Record<string, unknown>>): boolean => verb === "decision" || (verb === "start-anyway" && body.reason !== undefined);

/** What the two routes that write a ticket's Decisions read of the board: its tracker, clock and queue, how it starts a run past its overlap, wakes its pool and words its queue for the page. */
export type DecisionBoard = Readonly<{
  source: DecisionDeps["source"]; now: () => number; store: Readonly<{ get: () => Queue; set: (queue: Queue) => void }>;
  start: (key: string) => Promise<void>; wake: () => void; view: () => object;
}>;

/**
 * The board's two writes of a ticket's Decisions that a person asks for, by the path's `verb`: `decision`, and a `start-anyway` that gives a `reason`, which answers the queue with what was done. `key` and `body`
 * are the request's, `board` what it acts on.
 */
export async function decisionWritingRoute(board: DecisionBoard, { verb, key, body }: Readonly<{ verb: string; key: string; body: Readonly<Record<string, unknown>> }>): Promise<[number, unknown]> {
  const { source, now, store } = board;
  const deps = { source, now, landed: (written: Parameters<NonNullable<DecisionDeps["landed"]>>[0]) => store.set(decisionLanded(store.get(), written, now())) };
  if (verb === "decision") return decisionRoute(deps, key, body);
  const [status, done] = await startAnywayRoute({ ...deps, queue: () => store.get(), start: board.start }, key, body.reason);
  if (status !== 200) return [status, done];
  board.wake();
  return [200, { ...board.view(), ...(done as object) }];
}

/**
 * Start the queued run `key` past its overlap, saying why. The queue is asked first, so a refused start (which THROWS the board's sentence) writes no decision; a tracker that refuses the decision starts nothing; and
 * the queue is asked again after the write, since the run may have stopped being held meanwhile. `deps` are the tracker and the queue, `reason` the request's own `reason`.
 */
export async function startAnywayRoute(deps: StartAnywayDeps, key: string, reason: unknown): Promise<[number, unknown]> {
  const said = typeof reason === "string" ? reason.replace(/\s+/g, " ").trim() : "";
  if (said === "" || said.length > ANSWER_CHARS) return [400, { error: `reason must say in at most ${ANSWER_CHARS} characters why the run starts now` }];
  const passed = startAnyway(deps.queue(), key, deps.now()).entries.find(({ ticket }) => ticket.key === key)!.overlapOverride!;
  const [status, written] = await recordDecision(deps, key, { text: `${START_ANYWAY_MARK} ${said} (it overlapped ${overlapWords(passed)})` });
  if (status !== 200) return [status, written];
  const { heading } = written as DecisionWritten;
  if (isStartingOnItsOwn(deps.queue(), key)) return [200, { startedAnyway: { heading, past: null } }];
  await deps.start(key);
  return [200, { startedAnyway: { heading, past: passed.holder } }];
}

/** The run `holder`, its `pull` request and the `path` an override passed, as the decision names them. PURE. */
const overlapWords = ({ holder, pull, path }: Override): string => `${holder}${pull === null ? "" : ` #${pull}`} on ${path ?? "its repository"}`;

/** Whether the run `key` on `queue` needs no override any more: it is at work, or queued with nothing holding its files. PURE. */
function isStartingOnItsOwn(queue: Queue, key: string): boolean {
  const entry = queue.entries.find(({ ticket }) => ticket.key === key);
  if (entry === undefined) return false;
  if (entry.phase === "queued") return heldOverlap(entry, queue.entries) === null;
  return entry.phase === "starting" || entry.phase === "running";
}
