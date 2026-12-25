// @ts-check
import { repeatedSince, retryLater } from "../accepted-writes/scope.ts";
import { holdsDecision, lastHeading, WHO_CHARS, withDecision } from "./answer-decision.ts";
import { ANSWER_CHARS, badName, dateOf, nameOf } from "../pool/pool-answer.ts";
import { DECISIONS_BUSY, holdDecisions, releaseDecisions } from "./decisions-lock.ts";
import type { Ticket, TicketSource } from "../ticket-source/source.ts";
import { decisionEntryCount } from "./ticket-decisions.ts";

/**
 * What the route reads and writes the ticket through, and the clock its entry is dated by. `landed` is told of the ticket as the tracker shows it with the decision, for a caller that keeps a copy (HEY-207); `wait` is the pause
 * before a read-back that lacks the entry is made again.
 */
export type DecisionDeps = Readonly<{ source: TicketSource; now: () => number; landed?: (ticket: Ticket) => void; wait?: () => Promise<void>; recorded?: (key: string, text: string) => void }>;

/** A decision to record. `recordOnly` is one the board writes for the record alone (HEY-406): only its own routes set it, never a request's body, and `recorded` is told of its text. */
export type GivenDecision = Readonly<{ text: string; who?: string; recordOnly?: true }>;

/** How long a read-back without the entry waits before it is made again: a tracker may answer a read from before the write. */
const READ_BACK_PAUSE_MS = 1000;
const pause = (): Promise<void> => new Promise((done) => setTimeout(done, READ_BACK_PAUSE_MS));

type FreshTicket = Awaited<ReturnType<TicketSource["read"]>>;

/** What the route answers: whether the entry was added (false when it is already the ticket's latest), and the heading it stands under. */
export type DecisionWritten = Readonly<{ key: string; added: boolean; heading: string }>;

/**
 * The first line of what an error says. PURE.
 * @param err the thrown value, an Error or anything else
 */
export const firstLine = (err: unknown): string => String((err as Error)?.message ?? err).split("\n")[0];

/**
 * `POST /api/queue/<KEY>/decision` with `{ text, who? }`: the decision appended to the ticket's Decisions under `## Decisions (<who>, <date>)`, `who` defaulting to the tracker's name for the key's person. A malformed
 * request or a tracker that cannot edit text is a 400, a ticket the tracker does not have a 404, a tracker that cannot be read a 503, a decision for a ticket while another decision or an answer for it is being written (`decisions-lock.ts`) a 409, and a write the tracker refuses a 502.
 * It sits under `/api/queue/<KEY>/` on purpose, so a worker can never write a decision into its own ticket: the ticket hook refuses every run a call of that shape. It needs no run on the board, so it queues nothing: a run whose ticket gains a decision is started on a round that answers it by the board's own sweep (A11-305).
 * @param deps what the route reads and writes the ticket through, and its clock
 * @param key the ticket's key
 * @param body the request's JSON body: `text`, and `who` when given
 */
export async function decisionRoute(deps: DecisionDeps, key: string, body: Readonly<Record<string, unknown>>): Promise<[number, unknown]> {
  const refusal = requestRefusal(body);
  if (refusal !== null) return [400, { error: refusal }];
  return recordDecision(deps, key, { text: body.text as string, ...(typeof body.who === "string" ? { who: body.who } : {}) });
}

/**
 * Append the decision `given` to `key`'s Decisions, holding the ticket's Decisions lock (`decisions-lock.ts`) for the read and the write: the one way a route that records a person's decision before it acts writes it
 * (this route, and A11-476's state and link routes). A ticket whose Decisions another write holds is a 409; otherwise as {@link decisionRoute} answers.
 * @param deps what the route reads and writes the ticket through, and its clock
 * @param key the ticket's key
 * @param given the decision's text, who it is from when given, and whether it is for the record alone
 */
export async function recordDecision(deps: DecisionDeps, key: string, given: GivenDecision): Promise<[number, unknown]> {
  return holdDecisions(key) ? writeHeld(deps, key, given) : busyAnswer(key);
}

async function writeHeld(deps: DecisionDeps, key: string, given: GivenDecision): Promise<[number, unknown]> {
  try {
    return await writeDecision(deps, key, given);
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
 * @param deps what the route reads and writes the ticket through, and its clock
 * @param key the ticket's key
 * @param given the decision's text, who it is from when given, and whether it is for the record alone
 */
async function writeDecision(deps: DecisionDeps, key: string, given: GivenDecision): Promise<[number, unknown]> {
  if (deps.source.updateTicketText === undefined) return [400, { error: `this tracker cannot edit ${key}'s text, so the decision cannot be recorded` }];
  const read = await readTicket(deps.source, key);
  if ("error" in read) return [503, { error: read.error }];
  if (read.ticket === null) return [404, { error: `the tracker has no ticket ${key}` }];
  return recordFresh({ deps, key, given, fresh: read.ticket });
}

/** `key` read fresh from `source`: its ticket, or the message of the read that threw. */
async function readTicket(source: TicketSource, key: string): Promise<{ ticket: FreshTicket } | { error: string }> {
  try {
    return { ticket: await source.read(key) };
  } catch (err) {
    return { error: `could not read ${key} from the tracker (${firstLine(err)}): nothing was recorded` };
  }
}

async function recordFresh({ deps, key, given, fresh }: Readonly<{ deps: DecisionDeps; key: string; given: GivenDecision; fresh: NonNullable<FreshTicket> }>): Promise<[number, unknown]> {
  const { source, now } = deps;
  const entered = entryFor(fresh.description, { text: given.text.trim(), who: await nameOf(source, given.who), date: dateOf(now()) });
  if (entered.added && given.recordOnly === true) deps.recorded?.(key, given.text.trim());
  const refusal = entered.added ? await writeConfirmed(deps, key, { before: fresh.description, after: entered.description }) : tellOfHeld(deps, fresh);
  const written: DecisionWritten = { key, added: entered.added, heading: entered.heading };
  return refusal === null ? [200, written] : [502, { error: refusal }];
}

/**
 * {@link withDecision} of `decision` on `description`, except that a repeat of a write that may have landed also counts it as written when the Decisions hold it anywhere since the write was first asked for (HEY-272).
 */
function entryFor(description: string, decision: Readonly<{ text: string; who: string; date: string }>): ReturnType<typeof withDecision> {
  const since = repeatedSince();
  if (since === null || !holdsDecision(description, { ...decision, date: dateOf(since) })) return withDecision(description, decision);
  return { description, added: false, heading: lastHeading(description) ?? "" };
}

/** Tells the caller of `deps` of the `ticket` that already holds the decision, so sending it again moves a stale copy. */
function tellOfHeld(deps: DecisionDeps, ticket: Ticket): null {
  deps.landed?.(ticket);
  return null;
}

/**
 * Writes the `change` of the description (`change.after` holds the decision) to `key` through `deps` and reads it back: "recorded" means the ticket shows it (HEY-207). Null when its Decisions hold more entries than `change.before` held, and the caller's copy is told,
 * else why the decision is not reported as recorded. Entries are counted and not compared, since a tracker may reformat markdown.
 */
async function writeConfirmed(deps: DecisionDeps, key: string, change: Readonly<{ before: string; after: string }>): Promise<string | null> {
  return await writeRefusal(deps, key, change.after) ?? confirmWritten(deps, key, decisionEntryCount(change.before));
}

/** Why the tracker of `deps` refused to write `description` to `key`, or null when it took it. */
async function writeRefusal(deps: DecisionDeps, key: string, description: string): Promise<string | null> {
  try {
    await deps.source.updateTicketText!(key, { description });
    return null;
  } catch (err) {
    return `${key}'s Decisions could not be written (${firstLine(err)}): nothing was recorded`;
  }
}

/** Reads `key` back through `deps`: null when its Decisions hold more than `before` entries, else why the decision is not reported as recorded, a read that fails included. */
async function confirmWritten(deps: DecisionDeps, key: string, before: number): Promise<string | null> {
  try {
    return await absentAfterTwoReads(deps, key, before);
  } catch (err) {
    return `the decision was sent to ${key}, but could not be confirmed (${firstLine(err)}): read the ticket before you send it again`;
  }
}

/** Null when `key`, read through `deps`, holds more than `before` entries, at once or after a pause, else that the decision was not recorded. */
async function absentAfterTwoReads(deps: DecisionDeps, key: string, before: number): Promise<string | null> {
  const { wait = pause } = deps;
  if (await isShown(deps, key, before)) return null;
  await wait();
  return await isShown(deps, key, before) ? null : `${key}'s Decisions do not show the decision after the write: it was not recorded`;
}

/** Whether `key`, read through `deps`, holds more than `before` entries in its Decisions; the caller's copy is told of the ticket when it does. */
async function isShown(deps: DecisionDeps, key: string, before: number): Promise<boolean> {
  const shown = await deps.source.read(key);
  if (shown === null || decisionEntryCount(shown.description) <= before) return false;
  deps.landed?.(shown);
  return true;
}

/**
 * Why the request itself is refused, or null: `text` is a string of at most {@link ANSWER_CHARS} characters with something in it, and `who`, when given, one line of at most {@link WHO_CHARS}. PURE.
 * @param body the request's JSON body
 */
function requestRefusal(body: Readonly<Record<string, unknown>>): string | null {
  const { text, who } = body;
  if (typeof text !== "string" || text.trim() === "") return "text must be the decision, and it is empty";
  if (text.trim().length > ANSWER_CHARS) return `the decision is over ${ANSWER_CHARS} characters`;
  const whoRefused = who !== undefined && (typeof who !== "string" || badName(who));
  if (whoRefused) return `who is one line of at most ${WHO_CHARS} characters`;
  return null;
}
