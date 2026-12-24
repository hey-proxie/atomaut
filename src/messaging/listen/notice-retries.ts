/**
 * The retries of the notices a refused chairman's message is owed (A11-502): the ones that could not be sent are tried again on each pass until they are told, or until their tries are spent.
 */

import { attemptAsync } from "../../lib/attempt.ts";
import { notReached } from "../converse.ts";
import { describeError } from "../ledger/ledger.ts";

/** How often the listener looks for a notice it could not send (A11-502): about one poll, the "next tick" the chairman's message missed. */
export const NOTICE_RETRY_EVERY_MS = 60_000;

/** The tries one notice gets after the first, counted from its `converse-notice` lines, before the listener gives up on it and says so. */
export const NOTICE_MAX_TRIES = 3;

/** A refused message older than this is not told again: a ledger from long ago is not replayed when the listener starts. */
export const NOTICE_MAX_AGE_MS = 24 * 60 * 60_000;

const NOTICE_ORIGIN = "converse-notice";

type NoticeLedger = { read: () => Record<string, any>[]; append: (entry: Record<string, unknown>) => unknown; };

/** A refused message the chairman was not told about, and the tries made since: what `retryUndeliveredNotices` sends again. */
type Unsent = { updateId: unknown; messageRef: string; tries: number; };

export type NoticeSend = (message: { text: string; replyTo?: string; }) => Promise<{ messageRef: string; }>;

type RetryPorts = {
  ledger: NoticeLedger;
  send: NoticeSend;
  now: () => number;
  log: (line: string) => void;
};

/**
 * Runs `retryUndeliveredNotices` now and every `NOTICE_RETRY_EVERY_MS` until `signal` aborts, one pass at a time. A pass that throws (the ledger could not be
 * read) is said on the journal and the next one runs. Returns the stop, which the listener awaits before it releases its lock: it clears the timer and
 * waits for a pass already under way, so no line is written after the lock is gone.
 * @param options the ports the passes run with, `signal` which ends them, and `every` the milliseconds between them
 */
export function startNoticeRetries(options: RetryPorts & { signal: AbortSignal; every?: number; }): () => Promise<void> {
  const { signal, every = NOTICE_RETRY_EVERY_MS, ...port } = options;
  const passes = retryPasses(port, signal);
  const timer = setInterval(passes.tick, every);
  signal.addEventListener("abort", () => clearInterval(timer), { once: true });
  passes.tick();
  return async () => {
    clearInterval(timer);
    await passes.idle();
  };
}

function retryPasses(port: RetryPorts, signal: AbortSignal): { tick: () => void; idle: () => Promise<void>; } {
  let inFlight: Promise<void> | null = null;
  const pass = async () => {
    try {
      await retryOnce(port);
    } finally {
      inFlight = null;
    }
  };
  const tick = () => { if (inFlight === null && !signal.aborted) inFlight = pass(); };
  return { tick, idle: async () => { await inFlight; } };
}

async function retryOnce(port: RetryPorts): Promise<void> {
  const retried = await attemptAsync(() => retryUndeliveredNotices(port));
  if (!retried.ok) port.log(`messaging:listen: the undelivered notices could not be read: ${describeError(retried.error)}`);
}

/**
 * THE NOTICE A REFUSED MESSAGE OWED THE CHAIRMAN IS SENT AGAIN (A11-502). `tellingWhenUndelivered` tells him once, at the time; when that send fails too,
 * the ledger holds the `refused` line with no `ackRef` and nobody was told. Only the notice is sent again, as a reply to his message: the ledger never holds
 * his words, so the message itself cannot be. Each try is one `converse-notice` line; the last failure is said once on the journal, and nothing tries after it.
 * @param ports the `ledger` whose lines are read at the time `now`, the `send` that tells the chairman, and the `log` the last failure is said on
 */
export async function retryUndeliveredNotices(ports: RetryPorts): Promise<void> {
  for (const unsent of undeliveredNotices(ports.ledger.read(), ports.now())) await retryNotice(unsent, ports);
}

/** One more try at the notice `unsent` names, written to the ledger of `ports`; the last failed try is said on their journal. */
async function retryNotice(unsent: Unsent, ports: { ledger: NoticeLedger; send: NoticeSend; log: (line: string) => void; }): Promise<void> {
  const attemptNumber = unsent.tries + 1;
  const ack = await sendNotice(ports.send, unsent.messageRef);
  ports.ledger.append({
    direction: "out", origin: NOTICE_ORIGIN, updateId: unsent.updateId, messageRef: unsent.messageRef, ackRef: ack.ref, attempt: attemptNumber,
    error: ack.error === null ? null : describeError(ack.error),
  });
  if (ack.ref === null && attemptNumber >= NOTICE_MAX_TRIES) {
    ports.log(`messaging:listen: the chairman's message ${String(unsent.updateId)} was not delivered and could not be acknowledged after ${NOTICE_MAX_TRIES} tries`);
  }
}

/**
 * PURE. The refused messages in `lines` whose notice was never sent (`isUntoldRefusal`), at most `NOTICE_MAX_AGE_MS` old at `nowMs`, with no `converse-notice`
 * line for its `updateId` that has an `ackRef`, and fewer than `NOTICE_MAX_TRIES` tries of its own.
 * @param lines the ledger lines to read
 * @param nowMs the time, in milliseconds, the age of each refusal is taken at
 */
export function undeliveredNotices(lines: Record<string, any>[], nowMs: number): Unsent[] {
  const notices = lines.filter((line) => line.origin === NOTICE_ORIGIN);
  return lines
    .filter((line) => isUntoldRefusal(line, nowMs))
    .map((line) => ({ line, tries: notices.filter((notice) => notice.updateId === line.updateId) }))
    .filter(({ tries }) => tries.length < NOTICE_MAX_TRIES && !tries.some((notice) => notice.ackRef !== null))
    .map(({ line, tries }) => ({ updateId: line.updateId, messageRef: String(line.messageRef), tries: tries.length }));
}

/**
 * Whether `line` is the one `tellingWhenUndelivered` writes when its notice could not be sent. ONLY THAT ONE: `converse.ts` writes its own `refused` line,
 * always with a `delivery` field, and there `ackRef` is its "Got it" acknowledgement, sent apart from the "not delivered" notice; reading a null there as
 * "not told" would send the notice twice.
 * @param line the ledger line to test
 * @param nowMs the time, in milliseconds, the line's age is taken at
 */
function isUntoldRefusal(line: Record<string, any>, nowMs: number): boolean {
  return line.origin === "converse" && line.verdict === "refused" && !("delivery" in line) && line.ackRef === null && nowMs - Date.parse(String(line.ts)) <= NOTICE_MAX_AGE_MS;
}

/**
 * Tells the chairman his message `replyTo` was not delivered, through `send`. Never throws: a failed send is `ref: null` with its `error`.
 * @param send the port that sends the notice
 * @param replyTo the ref of the chairman's message the notice answers
 */
export async function sendNotice(send: NoticeSend, replyTo: string): Promise<{ ref: string | null; error: unknown; }> {
  try {
    return { ref: (await send({ text: notReached(), replyTo })).messageRef, error: null };
  } catch (error) {
    return { ref: null, error };
  }
}
