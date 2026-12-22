// @ts-check
/** module: a Start anyway that says why (HEY-297): the reason is recorded in the ticket's Decisions, and then the run starts past its overlap */
import { type DecisionDeps, type DecisionWritten, recordDecision } from "./decision-route.ts";
import { START_ANYWAY_MARK } from "./decisions-change.ts";
import { ANSWER_CHARS } from "./pool-answer.ts";
import type { Entry, Queue } from "./queue/queue-entries-and-outcomes.ts";
import { heldOverlap, startAnyway } from "./queue/queue-transitions.ts";

/** What the route needs beside the tracker: the queue as it is now, and the board's own override of a queued run's overlap. */
export type StartAnywayDeps = DecisionDeps & Readonly<{ queue: () => Queue; start: (key: string) => Promise<void> }>;

/** What a recorded Start anyway answers: the heading the reason stands under, and the run it was started past, or null when nothing held it any more once the reason was written, so it starts on its own. */
export type StartedAnyway = Readonly<{ heading: string; past: string | null }>;

type Override = NonNullable<Entry["overlapOverride"]>;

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
