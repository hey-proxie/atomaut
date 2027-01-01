// @ts-check
import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import { hasFeatures } from "../../plugins/has-features.ts";
import { repeatedSince, retryLater } from "../accepted-writes/scope.ts";
import { isTicketArchived } from "../missing-tickets/archived.ts";
import { dateOf, isBadName, nameOf } from "../pool/pool-answer.ts";
import { ANSWER_CHARS } from "../pool/pool-answer/answer-refusals.ts";
import { hasDecision, lastHeading, WHO_CHARS, withDecision } from "./answer-decision.ts";
import type { DecisionDependencies, DecisionEntry, DecisionWritten, DescriptionChange, EditingDependencies, FreshRead, GivenDecision, RecordingInput } from "./decision-route.types.ts";
import { DECISIONS_BUSY, holdDecisions, releaseDecisions } from "./decisions-lock.ts";
import { decisionEntryCount } from "./ticket-decisions.ts";

/** How long a read-back without the entry waits before it is made again: a tracker may answer a read from before the write. */
const READ_BACK_PAUSE_MS = 1000;
const pause = (): Promise<void> => new Promise((done) => setTimeout(done, READ_BACK_PAUSE_MS));

/**
 * The first line of what an error says. PURE.
 * @param error the thrown value, an Error or anything else
 */
export const firstLine = (error: unknown): string => String((error as Error)?.message ?? error).split("\n", 1)[0];

/**
 * `POST /api/queue/<KEY>/decision` with `{ text, who? }`: the decision appended to the ticket's Decisions under `## Decisions (<who>, <date>)`, `who` defaulting to the tracker's name for the key's person. A malformed
 * request or a tracker that cannot edit text is a 400, a ticket the tracker does not have a 404, a tracker that cannot be read a 503, a decision for a ticket while another decision or an answer for it is being written (`decisions-lock.ts`) a 409, and a write the tracker refuses a 502.
 * It sits under `/api/queue/<KEY>/` on purpose, so a worker can never write a decision into its own ticket: the ticket hook refuses every run a call of that shape. It needs no run on the board, so it queues nothing: a run whose ticket gains a decision is started on a round that answers it by the board's own sweep (A11-305).
 * @param dependencies what the route reads and writes the ticket through, and its clock
 * @param key the ticket's key
 * @param body the request's JSON body: `text`, and `who` when given
 */
export async function decisionRoute(dependencies: DecisionDependencies, key: string, body: Readonly<Record<string, unknown>>): Promise<[number, unknown]> {
  const refusal = requestRefusal(body);
  if (refusal !== null) return [400, { error: refusal }];
  return recordDecision(dependencies, key, { text: body.text as string, ...(typeof body.who === "string" && { who: body.who }) });
}

/**
 * Append the decision `given` to `key`'s Decisions, holding the ticket's Decisions lock (`decisions-lock.ts`) for the read and the write: the one way a route that records a person's decision before it acts writes it
 * (this route, and A11-476's state and link routes). A ticket whose Decisions another write holds is a 409; otherwise as {@link decisionRoute} answers.
 * @param dependencies what the route reads and writes the ticket through, and its clock
 * @param key the ticket's key
 * @param given the decision's text, who it is from when given, and whether it is for the record alone
 */
export async function recordDecision(dependencies: DecisionDependencies, key: string, given: GivenDecision): Promise<[number, unknown]> {
  return holdDecisions(key) ? writeHeld(dependencies, key, given) : busyAnswer(key);
}

async function writeHeld(dependencies: DecisionDependencies, key: string, given: GivenDecision): Promise<[number, unknown]> {
  try {
    return await writeDecision(dependencies, key, given);
  } finally {
    releaseDecisions(key);
  }
}

/** The 409 for a ticket `key` whose Decisions another write holds, which a repeat of an accepted write tries again. */
function busyAnswer(key: string): [number, unknown] {
  retryLater();
  return [409, { error: DECISIONS_BUSY(key) }];
}

/**
 * Append `text` to `key`'s Decisions, read fresh from the tracker; a decision that is already the latest entry is not written again. Answers the status and what was done or why not.
 * @param dependencies what the route reads and writes the ticket through, and its clock
 * @param key the ticket's key
 * @param given the decision's text, who it is from when given, and whether it is for the record alone
 */
async function writeDecision(dependencies: DecisionDependencies, key: string, given: GivenDecision): Promise<[number, unknown]> {
  const { source } = dependencies;
  if (!hasFeatures(source, "updateTicketText")) return [400, { error: `this tracker cannot edit ${key}'s text, so the decision cannot be recorded` }];
  const read = await readTicket(source, key);
  if ("error" in read) return [503, { error: read.error }];
  if (read.ticket === null) return [404, { error: `the tracker has no ticket ${key}` }];
  return recordFresh({ dependencies: { ...dependencies, source }, key, given, fresh: read.ticket });
}

/**
 * `key` read fresh from `source`: its ticket, or the message of the read that threw.
 * @param source the tracker
 * @param key the ticket's key
 */
async function readTicket(source: TicketSource, key: string): Promise<FreshRead> {
  try {
    return { ticket: await source.read(key) };
  } catch (error) {
    return { error: `could not read ${key} from the tracker (${firstLine(error)}): nothing was recorded` };
  }
}

/**
 * Records the decision given on the fresh ticket, or tells of it when the tracker already holds it.
 * @param input the route's dependencies, the ticket's key, the decision given and the fresh ticket it is recorded on
 */
async function recordFresh(input: RecordingInput): Promise<[number, unknown]> {
  const { dependencies, key, given, fresh } = input;
  const { source, now } = dependencies;
  const entered = entryFor(fresh.description, { text: given.text.trim(), who: await nameOf(source, given.who), date: dateOf(now()) });
  if (entered.added && given.recordOnly === true) dependencies.recorded?.(key, given.text.trim());
  const refusal = entered.added ? await writeConfirmed(dependencies, key, { before: fresh.description, after: entered.description }) : tellOfHeld(dependencies, fresh);
  const written: DecisionWritten = { key, added: entered.added, heading: entered.heading };
  return refusal === null ? [200, written] : [502, { error: refusal }];
}

/**
 * {@link withDecision} of `decision` on `description`, except that a repeat of a write that may have landed also counts it as written when the Decisions hold it anywhere since the write was first asked for (HEY-272).
 * @param description the ticket's description
 * @param decision the decision to write
 */
function entryFor(description: string, decision: DecisionEntry): ReturnType<typeof withDecision> {
  const since = repeatedSince();
  if (since === null || !hasDecision(description, { ...decision, date: dateOf(since) })) return withDecision(description, decision);
  return { description, added: false, heading: lastHeading(description) ?? "" };
}

/**
 * Tells the caller of `dependencies` of the `ticket` that already holds the decision, so sending it again moves a stale copy.
 * @param dependencies what the route reads and writes the ticket through
 * @param ticket the ticket as the tracker shows it
 */
function tellOfHeld(dependencies: DecisionDependencies, ticket: Ticket): null {
  dependencies.landed?.(ticket);
  return null;
}

/**
 * Writes the `change` of the description (`change.after` holds the decision) to `key` through `dependencies` and reads it back: "recorded" means the ticket shows it (HEY-207). Null when its Decisions hold more entries than `change.before` held, and the caller's copy is told,
 * else why the decision is not reported as recorded. Entries are counted and not compared, since a tracker may reformat markdown.
 * @param dependencies what the route reads and writes the ticket through
 * @param key the ticket's key
 * @param change the description before the write and the one written
 */
async function writeConfirmed(dependencies: EditingDependencies, key: string, change: DescriptionChange): Promise<string | null> {
  return await writeRefusal(dependencies, key, change.after) ?? confirmWritten(dependencies, key, decisionEntryCount(change.before));
}

/**
 * Why the tracker of `dependencies` refused to write `description` to `key`, or null when it took it.
 * @param dependencies what the route writes the ticket through
 * @param key the ticket's key
 * @param description the description to write
 */
async function writeRefusal(dependencies: EditingDependencies, key: string, description: string): Promise<string | null> {
  try {
    await dependencies.source.updateTicketText(key, { description });
    return null;
  } catch (error) {
    if (isTicketArchived(error)) return `${key} is archived, so its Decisions cannot be written: nothing was recorded`;
    return `${key}'s Decisions could not be written (${firstLine(error)}): nothing was recorded`;
  }
}

/**
 * Reads `key` back through `dependencies`: null when its Decisions hold more than `before` entries, else why the decision is not reported as recorded, a read that fails included.
 * @param dependencies what the route reads the ticket through
 * @param key the ticket's key
 * @param before how many entries the Decisions held before the write
 */
async function confirmWritten(dependencies: DecisionDependencies, key: string, before: number): Promise<string | null> {
  try {
    return await absentAfterTwoReads(dependencies, key, before);
  } catch (error) {
    return `the decision was sent to ${key}, but could not be confirmed (${firstLine(error)}): read the ticket before you send it again`;
  }
}

/**
 * Null when `key`, read through `dependencies`, holds more than `before` entries, at once or after a pause, else that the decision was not recorded.
 * @param dependencies what the route reads the ticket through, and the pause before a read-back
 * @param key the ticket's key
 * @param before how many entries the Decisions held before the write
 */
async function absentAfterTwoReads(dependencies: DecisionDependencies, key: string, before: number): Promise<string | null> {
  const { wait = pause } = dependencies;
  if (await isShown(dependencies, key, before)) return null;
  await wait();
  return await isShown(dependencies, key, before) ? null : `${key}'s Decisions do not show the decision after the write: it was not recorded`;
}

/**
 * Whether `key`, read through `dependencies`, holds more than `before` entries in its Decisions; the caller's copy is told of the ticket when it does.
 * @param dependencies what the route reads the ticket through, and who is told of it
 * @param key the ticket's key
 * @param before how many entries the Decisions held before the write
 */
async function isShown(dependencies: DecisionDependencies, key: string, before: number): Promise<boolean> {
  const shown = await dependencies.source.read(key);
  if (shown === null || decisionEntryCount(shown.description) <= before) return false;
  dependencies.landed?.(shown);
  return true;
}

/**
 * Why the request itself is refused, or null: `text` is a string of at most {@link ANSWER_CHARS} characters with something in it, and `who`, when given, one line of at most {@link WHO_CHARS}. PURE.
 * @param body the request's JSON body
 */
export function requestRefusal(body: Readonly<Record<string, unknown>>): string | null {
  const { text, who } = body;
  if (typeof text !== "string" || text.trim() === "") return "text must be the decision, and it is empty";
  if (text.trim().length > ANSWER_CHARS) return `the decision is over ${ANSWER_CHARS} characters`;
  const whoRefused = who !== undefined && (typeof who !== "string" || isBadName(who));
  if (whoRefused) return `who is one line of at most ${WHO_CHARS} characters`;
  return null;
}
