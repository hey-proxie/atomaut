// @ts-check
// module: a person's decision written into a ticket's Decisions with no run waiting on one (A11-467) -- `POST /api/queue/<KEY>/decision`
//
// THE TICKET RECORDS THE DECISION FIRST. `atomaut mcp`'s `add_decision` sends a decision here, and the board appends it to the ticket's Decisions through its tracker source, as `## Decisions (<who>, <date>)` with one
// `**Decision:**` bullet (`withDecision`), the form `decisionsOf` reads for reviewers, planners and workers. Unlike the answer route it needs no run on the board: a run whose ticket gains a decision while its pull requests
// are open is started on a round that answers it by the board's own sweep (A11-305), so nothing here queues anything.
//
// IT LIVES UNDER `/api/queue/<KEY>/` ON PURPOSE. The ticket hook refuses every run a call of that shape (`BOARD_ROUTE_REFUSAL`), so a worker can never write a decision into its own ticket: only a person's key does, and the board itself, which writes the deciding agent's Decision through it after it read the agent's decision file (A11-553; the agent's reason is the one agent-written text the Decisions hold, under its own heading `the deciding agent`).
import { repeatedSince, retryLater } from "./accepted-writes/scope.ts";
import { holdsDecision, lastHeading, WHO_CHARS, withDecision } from "./answer-decision.ts";
import { ANSWER_CHARS, badName, dateOf, nameOf } from "./pool-answer.ts";
import { DECISIONS_BUSY, holdDecisions, releaseDecisions } from "./decisions-lock.ts";
import type { Ticket, TicketSource } from "./source.ts";
import { decisionEntryCount } from "./ticket-decisions.ts";

/**
 * What the route reads and writes the ticket through, and the clock its entry is dated by. `landed` is told of the ticket as the tracker shows it with the decision, for a caller that keeps a copy (HEY-207); `wait` is the pause
 * before a read-back that lacks the entry is made again.
 */
export type DecisionDeps = Readonly<{ source: TicketSource; now: () => number; landed?: (ticket: Ticket) => void; wait?: () => Promise<void> }>;

/** How long a read-back without the entry waits before it is made again: a tracker may answer a read from before the write. */
const READ_BACK_PAUSE_MS = 1000;
const pause = (): Promise<void> => new Promise((done) => setTimeout(done, READ_BACK_PAUSE_MS));

/** What the route answers: whether the entry was added (false when it is already the ticket's latest), and the heading it stands under. */
export type DecisionWritten = Readonly<{ key: string; added: boolean; heading: string }>;

/** The first line of what an error says. PURE. */
export const firstLine = (err: unknown): string => String((err as Error)?.message ?? err).split("\n")[0];

/**
 * `POST /api/queue/<KEY>/decision` with `{ text, who? }`: the decision appended to the ticket's Decisions under `## Decisions (<who>, <date>)`, `who` defaulting to the tracker's name for the key's person. A malformed
 * request or a tracker that cannot edit text is a 400, a ticket the tracker does not have a 404, a tracker that cannot be read a 503, a decision for a ticket while another decision or an answer for it is being written (`decisions-lock.ts`) a 409, and a write the tracker refuses a 502.
 */
export async function decisionRoute(deps: DecisionDeps, key: string, body: Readonly<Record<string, unknown>>): Promise<[number, unknown]> {
  const refusal = requestRefusal(body);
  if (refusal !== null) return [400, { error: refusal }];
  return recordDecision(deps, key, { text: body.text as string, ...(typeof body.who === "string" ? { who: body.who } : {}) });
}

/**
 * Append the decision `given` to `key`'s Decisions, holding the ticket's Decisions lock (`decisions-lock.ts`) for the read and the write: the one way a route that records a person's decision before it acts writes it
 * (this route, and A11-476's state and link routes). A ticket whose Decisions another write holds is a 409; otherwise as {@link decisionRoute} answers.
 */
export async function recordDecision(deps: DecisionDeps, key: string, given: Readonly<{ text: string; who?: string }>): Promise<[number, unknown]> {
  if (!holdDecisions(key)) return busyAnswer(key);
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

/** Append `text` to `key`'s Decisions, read fresh from the tracker; a decision that is already the latest entry is not written again. Answers the status and what was done or why not. */
async function writeDecision(deps: DecisionDeps, key: string, given: Readonly<{ text: string; who?: string }>): Promise<[number, unknown]> {
  const { source, now } = deps;
  if (source.updateTicketText === undefined) return [400, { error: `this tracker cannot edit ${key}'s text, so the decision cannot be recorded` }];
  let fresh: Awaited<ReturnType<TicketSource["read"]>>;
  try {
    fresh = await source.read(key);
  } catch (err) {
    return [503, { error: `could not read ${key} from the tracker (${firstLine(err)}): nothing was recorded` }];
  }
  if (fresh === null) return [404, { error: `the tracker has no ticket ${key}` }];
  const entered = entryFor(fresh.description, { text: given.text.trim(), who: await nameOf(source, given.who), date: dateOf(now()) });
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

/** Why the request itself is refused, or null: `text` is a string of at most {@link ANSWER_CHARS} characters with something in it, and `who`, when given, one line of at most {@link WHO_CHARS}. PURE. */
function requestRefusal(body: Readonly<Record<string, unknown>>): string | null {
  const { text, who } = body;
  if (typeof text !== "string" || text.trim() === "") return "text must be the decision, and it is empty";
  if (text.trim().length > ANSWER_CHARS) return `the decision is over ${ANSWER_CHARS} characters`;
  const whoRefused = who !== undefined && (typeof who !== "string" || badName(who));
  if (whoRefused) return `who is one line of at most ${WHO_CHARS} characters`;
  return null;
}
