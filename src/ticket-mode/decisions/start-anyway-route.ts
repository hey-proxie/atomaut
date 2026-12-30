// @ts-check
/** module: a Start anyway that says why (HEY-297): the reason is recorded in the ticket's Decisions, and then the run starts past its overlap */
import { present } from "../../lib/present.ts";
import { isBadName } from "../pool/pool-answer.ts";
import { ANSWER_CHARS } from "../pool/pool-answer/answer-refusals.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import { heldOverlap, startAnywayWith } from "../queue/queue-transitions.ts";
import { WHO_CHARS } from "./answer-decision.ts";
import { recordDecision } from "./decision-route.ts";
import type { DecisionWritten } from "./decision-route.types.ts";
import { START_ANYWAY_MARK } from "./decisions-change.ts";
import type { OverlapOverride, StartAnywayDependencies } from "./start-anyway-route.types.ts";

/**
 * Start the queued run `key` past its overlap, saying why. The queue is asked first, so a refused start (which THROWS the board's sentence) writes no decision; a tracker that refuses the decision starts nothing; and
 * the queue is asked again after the write, since the run may have stopped being held meanwhile.
 * @param dependencies the tracker and the queue
 * @param key the queued run to start
 * @param body the request's own: its `reason`, and the `who` the entry is headed with when it names one
 */
export async function startAnywayRoute(dependencies: StartAnywayDependencies, key: string, body: Readonly<Record<string, unknown>>): Promise<[number, unknown]> {
  const [who, said] = [body.who, oneLine(body.reason)];
  if (!isAbsentOrName(who)) return [400, { error: `who is one line of at most ${WHO_CHARS} characters` }];
  if (said === "" || said.length > ANSWER_CHARS) return [400, { error: `reason must say in at most ${ANSWER_CHARS} characters why the run starts now` }];
  const passed = overlapPassed(dependencies, key);
  const [status, written] = await recordDecision(dependencies, key, { text: `${START_ANYWAY_MARK} ${said} (it overlapped ${overlapWords(passed)})`, ...(who !== undefined && { who }), recordOnly: true });
  if (status !== 200) return [status, written];
  const { heading } = written as DecisionWritten;
  if (isStartingOnItsOwn(dependencies.queue(), key)) return [200, { startedAnyway: { heading, past: null } }];
  await dependencies.start(key);
  return [200, { startedAnyway: { heading, past: passed.holder } }];
}

/** The overlap the queued run `key` would be started past now, by the queue of `dependencies`. THROWS the board's sentence when it may not be. */
function overlapPassed(dependencies: StartAnywayDependencies, key: string): OverlapOverride {
  const started = startAnywayWith(dependencies.queue(), key, { now: dependencies.now(), canUnlink: dependencies.source.unlink !== undefined }).entries.find(({ ticket }) => ticket.key === key);
  return present(started?.overlapOverride, "the overlap the run was started past");
}

/** Whether `who` is left out, or is a name an entry may be headed with. PURE. */
const isAbsentOrName = (who: unknown): who is string | undefined => who === undefined || (typeof who === "string" && !isBadName(who));

/** `reason` on one line, so that the entry it goes into is one bullet, or empty when it is not text. PURE. */
const oneLine = (reason: unknown): string => (typeof reason === "string" ? reason.replaceAll(/\s+/g, " ").trim() : "");

/** The run `holder`, its `pull` request and the `path` an override passed, as the decision names them. PURE. */
const overlapWords = ({ holder, pull, path }: OverlapOverride): string => `${holder}${pull === null ? "" : ` #${pull}`} on ${path === null ? "its repository" : path}`;

/** Whether the run `key` on `queue` needs no override any more: it is at work, or queued with nothing holding its files. PURE. */
function isStartingOnItsOwn(queue: Queue, key: string): boolean {
  const entry = queue.entries.find(({ ticket }) => ticket.key === key);
  if (entry === undefined) return false;
  if (entry.phase === "queued") return heldOverlap(entry, queue.entries) === null;
  return entry.phase === "starting" || entry.phase === "running";
}
