import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";

/**
 * The delivery statuses. `deferred` is refused by the token bucket: nothing is lost, the next tick tries again. `digested` is refused by the hourly cap: held for the ONE
 * digest line, never dropped. `withdrawn` is resolved before the digest naming it went out, so the digest must not name it. `edited` is an existing message rewritten (the
 * open-asks list): not a send, so it never spends the hour's allowance. `pinned` is bookkeeping that rings nobody and is not a send. `given-up` is the last line of a message
 * that kept failing and is not tried again.
 */
export const STATUS = Object.freeze({
  sent: "sent",
  deferred: "deferred",
  digested: "digested",
  failed: "failed",
  withdrawn: "withdrawn",
  invalid: "invalid",
  edited: "edited",
  pinned: "pinned",
  givenUp: "given-up",
});

/** The open-asks list is a message of its own, never an ask: `applyLine` leaves it out of the per-key fold (`asks.ts` folds it). */
export const ASKS_LIST_KIND = "asks-list";

const REDACTED = "<redacted>";
const CAUSE_DEPTH = 5;
const SECRET_ASSIGNMENT = /\b(token|secret|password|passwd|api[_-]?key|authorization)(["']?\s*[=:]\s*["']?(?:(?:Bearer|Basic)\s+)?)[^\s"',;&]+/gi;

/** Ordered, most specific first: the catch-all at the end is the net, not the rule. */
const TOKEN_SHAPES = Object.freeze([
  [/\/bot\d+:[A-Za-z0-9_-]+/g, "/bot<redacted>"],
  [/\b\d{6,}:[A-Za-z0-9_-]{20,}/g, REDACTED],
  [/\bgh[pousr]_[A-Za-z0-9]{20,}/g, REDACTED],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}/g, REDACTED],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}/g, REDACTED],
  [/\bsk-[A-Za-z0-9_-]{20,}/g, REDACTED],
  [/\bAKIA[0-9A-Z]{16}\b/g, REDACTED],
  [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]*/g, REDACTED],
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, `$1 ${REDACTED}`],
  [/\b[A-Za-z0-9_-]{32,}\b/g, REDACTED],
] as [RegExp, string][]);

/**
 * An error as one redacted line, its `cause` chain included: `fetch` failures keep the URL (and so the token) in the cause.
 * @param error the error to describe
 */
export function describeError(error: unknown): string {
  const parts = [];
  let current = error;
  for (let depth = 0; depth < CAUSE_DEPTH && current !== undefined && current !== null; depth += 1) {
    parts.push(current instanceof Error ? `${current.name}: ${current.message}` : String(current));
    current = current instanceof Error ? current.cause : undefined;
  }
  return redact(parts.join(" <- "));
}

/**
 * Returns: `text` with every token-shaped string replaced
 * @param text the text to redact
 */
export function redact(text: string): string {
  const keyed = text.replace(SECRET_ASSIGNMENT, (_whole, name, separator) => `${name}${separator}${REDACTED}`);
  return TOKEN_SHAPES.reduce((current, [shape, replacement]) => current.replace(shape, replacement), keyed);
}

/**
 * One outbound attempt as a ledger line, with every design-mandated field present (null when it does not apply) so a reader never
 * has to distinguish "absent" from "not recorded". `extra` carries what the fold needs: `kind`, `stateHash`, `reminder`, `covers`.
 * @param options the attempt's fields
 * @param options.key the key the attempt is about
 * @param options.provider the provider the attempt went through
 * @param options.status the attempt's status, from STATUS
 * @param options.providerMessageId the provider's id for the message, or null
 * @param options.error the redacted error, or null
 */
export function deliveryLine({ key, provider, status, providerMessageId = null, error = null, ...extra }: {
        key: string; provider: string; status: string; providerMessageId?: string | null; error?: string | null;
        [extra: string]: unknown;
    }) {
  return { key, provider, status, providerMessageId, error, ...extra };
}

/**
 * The ledger at a path. Nothing secret-shaped is written: a failed `fetch` quotes the token-bearing URL in its message, so `append` redacts an error at the
 * boundary, whoever forgot to. `now` is injected so a test owns the clock.
 * @param options where the ledger is and the clock it stamps lines with
 * @param options.path the ledger's file
 * @param options.now the clock, in epoch milliseconds
 */
export function createLedger({ path, now }: { path: string; now: () => number; }): { path: string; append: (entry: Record<string, unknown>) => Record<string, any>; read: () => Record<string, any>[]; } {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  return {
    path,
    append: (entry) => appendLine({ path, now }, entry),
    read: () => readLedgerLines(path),
  };
}

function appendLine({ path, now }: { path: string; now: () => number; }, entry: Record<string, unknown>): Record<string, any> {
  const line: Record<string, any> = { ...entry, ts: new Date(now()).toISOString() };
  if (typeof line.error === "string") line.error = redact(line.error);
  appendFileSync(path, `${JSON.stringify(line)}\n`, { mode: 0o600 });
  return line;
}

export function readLedgerLines(path: string): Record<string, any>[] {
  return ledgerText(path).split("\n").flatMap((text, index) => (text.trim() === "" ? [] : [parsedLine(text, `ledger ${path}: line ${index + 1}`)]));
}

function ledgerText(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "";
    throw error;
  }
}

/**
 * Fail closed on the `text` of the line named `where`: skipping a line the core cannot read could send again what it already sent.
 * @param text the line's text
 * @param where the line's place in the file, for the error
 */
function parsedLine(text: string, where: string): Record<string, any> {
  try {
    return JSON.parse(text);
  } catch (cause) {
    throw new Error(`${where} is not JSON`, { cause });
  }
}

/**
 * What the core remembers about one key.
 * `open`: the chairman has been told (or the digest holding it is pending) and has not been told it cleared.
 * `pending`: held for the digest line, with the text to name it by.
 */
export type KeyRecord = {
  open: boolean; lastNotifiedAt: number; reminders: number; stateHash: string; messageRef: string | null;
  clearedAt: number | null; pending: { kind: string; text: string } | null;
  /** The sends that failed since the last delivered one, when the first of them (or of its deferrals) was, and whether the message was given up. */
  failedTries: number; firstUnsentAt: number | null; lastError: string | null; givenUp: boolean;
};

/**
 * The ledger is also the memory: a core that held "already sent" only in memory would resend the same row after every restart. So there is no second state file to drift
 * from the log, and `foldLedger` rebuilds what the core needs from the lines; an attempt the log does not hold did not happen.
 * @param lines the ledger's lines, oldest first
 */
export function foldLedger(lines: Record<string, any>[]): Map<string, KeyRecord> {
  const state = new Map();
  for (const line of lines) applyLine(state, line);
  return state;
}

/**
 * Applies one ledger line. A `digested` line applies the effect of the message it stands in for (the chairman WILL be told, in the
 * digest), so reminders count from the overflow rather than starting over; the digest line then only clears `pending`.
 * @param state the fold so far, by key
 * @param line the ledger line to apply
 */
export function applyLine(state: Map<string, KeyRecord>, line: Record<string, any>) {
  if (line.direction === "in" || typeof line.key !== "string") return;
  const at = Date.parse(line.ts);
  if (line.kind === ASKS_LIST_KIND) return;
  if (line.kind === "digest") return applyDigestLine(state, line);
  applyStatus(recordFor(state, line.key), line, at);
}

function applyDigestLine(state: Map<string, KeyRecord>, line: Record<string, any>): void {
  if (line.status === STATUS.sent) clearPending(state, line.covers ?? []);
}

function applyStatus(record: KeyRecord, line: Record<string, any>, at: number): void {
  if (line.status === STATUS.sent || line.status === STATUS.digested) {
    applyNotification(record, line, at);
  } else if (line.status === STATUS.failed || line.status === STATUS.deferred) {
    noteUnsent(record, line, at);
  } else if (line.status === STATUS.givenUp) {
    Object.assign(record, { givenUp: true });
  } else if (line.status === STATUS.withdrawn) {
    Object.assign(record, { open: false, clearedAt: at, pending: null });
  }
}

const unsentNone = (): Pick<KeyRecord, "failedTries" | "firstUnsentAt" | "lastError"> => ({ failedTries: 0, firstUnsentAt: null, lastError: null });

function applyNotification(record: KeyRecord, line: Record<string, any>, at: number): void {
  const pending = line.status === STATUS.digested ? { kind: line.kind, text: line.text ?? line.key } : null;
  Object.assign(record, notificationFields(record, line, at), { pending }, unsentNone());
}

/**
 * A failed send counts as a try. A deferred one was not tried, and only starts the clock.
 * @param record the key's record so far
 * @param line the failed or deferred line
 * @param at when the line was written, in epoch milliseconds
 */
function noteUnsent(record: KeyRecord, line: Record<string, any>, at: number): void {
  const tried = line.status === STATUS.failed ? { failedTries: record.failedTries + 1, lastError: line.error ?? null } : {};
  Object.assign(record, { firstUnsentAt: record.firstUnsentAt ?? at, ...tried });
}

function clearPending(state: Map<string, KeyRecord>, keys: string[]): void {
  for (const key of keys) {
    const record = state.get(key);
    if (record) record.pending = null;
  }
}

function recordFor(state: Map<string, KeyRecord>, key: string): KeyRecord {
  let record = state.get(key);
  if (!record) {
    record = { open: false, lastNotifiedAt: 0, reminders: 0, stateHash: "", messageRef: null, clearedAt: null, pending: null, givenUp: false, ...unsentNone() };
    state.set(key, record);
  }
  return record;
}

/**
 * The fields of `record` a sent or digested notification `line`, written at `at`, changes: a sent one also names the message it went as. PURE.
 * @param record the key's record so far
 * @param line the notification's ledger line
 * @param at when the line was written, in epoch milliseconds
 */
function notificationFields(record: KeyRecord, line: Record<string, any>, at: number): Partial<KeyRecord> {
  const changed = changedByKind(line, at);
  if (line.status !== STATUS.sent) return changed;
  const messageRefBefore = changed.messageRef === undefined ? record.messageRef : changed.messageRef;
  return { ...changed, messageRef: line.providerMessageId ?? messageRefBefore };
}

/**
 * What a notification of `line`'s kind, written at `at`, changes: a clearing closes the key, a reminder counts, and anything else opens a new episode. PURE.
 * @param line the notification's ledger line
 * @param at when the line was written, in epoch milliseconds
 */
function changedByKind(line: Record<string, any>, at: number): Partial<KeyRecord> {
  if (line.kind === "cleared") return { open: false, clearedAt: at };
  if (line.kind === "reminder") return { reminders: line.reminder, lastNotifiedAt: at };
  return { open: true, lastNotifiedAt: at, reminders: 0, stateHash: line.stateHash, messageRef: null };
}

/**
 * Returns when each delivered outbound message went, for the hourly cap to restart from. An ask ticked in place is `sent` (the readers of
 * `kind: "cleared"` look for exactly that) and `edited: true`, and it reached the chairman as a rewrite, not a message: it is not counted.
 * @param lines the ledger's lines
 */
export function deliveredTimestamps(lines: Record<string, any>[]): number[] {
  return lines.filter((line) => line.direction !== "in" && line.status === STATUS.sent && line.edited !== true).map((line) => Date.parse(line.ts));
}
