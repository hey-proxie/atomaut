import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";

import { withoutNulls } from "../../lib/received.ts";
import { withSecretsReplaced } from "../../monitoring/secret-text.ts";
import type { DeliveryFields, KeyedLine, KeyRecord, KindChange, LedgerHandle, LedgerLine, LedgerOptions, NotificationChange, ParsedLine, WrittenLine } from "./ledger.types.ts";

/**
 * The delivery statuses. `deferred` is refused by the token bucket: nothing is lost, the next tick tries again. `digested` is refused by the hourly cap: held for the digest
 * of its audience, never dropped. `withdrawn` is resolved before the digest naming it went out, so the digest must not name it. `edited` is an existing message rewritten (the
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

/** The open-asks list is a message of its own, never an ask: `applyLine` leaves it out of the per-key fold (`asks/ask-fold.ts` folds it). */
export const ASKS_LIST_KIND = "asks-list";

const AS_WRITTEN = new WeakMap<LedgerLine, WrittenLine>();

const REDACTED = "<redacted>";
const CAUSE_DEPTH = 5;
/** Telegram's address, which carries the bot's token in its path: said apart from the list, so that the address stays readable. */
const BOT_ADDRESS = /\/bot\d+:[A-Za-z0-9_-]+/g;

/** The net for what no shape of the list names: any long run of token characters. */
const LONG_RUN = /\b[A-Za-z0-9_-]{32,}\b/g;

/**
 * Whether a cause in the chain is there: neither null nor undefined.
 * @param value the cause to check
 */
const isPresent = (value: unknown): boolean => value !== null && value !== undefined;

/**
 * An error as one redacted line, its `cause` chain included: `fetch` failures keep the URL (and so the token) in the cause.
 * @param error the error to describe
 */
export function describeError(error: unknown): string {
  const parts = [];
  let current = error;
  for (let depth = 0; depth < CAUSE_DEPTH && isPresent(current); depth += 1) {
    parts.push(Error.isError(current) ? `${current.name}: ${current.message}${codesOf(current)}` : String(current));
    current = Error.isError(current) ? current.cause : undefined;
  }
  return redact(parts.join(" <- "));
}

/**
 * The `code` of an error, and of each error an `AggregateError` holds: Node raises one with an empty message when every address of a host failed, so the codes are all it says.
 * @param error the error whose codes are read
 */
function codesOf(error: Error): string {
  const held = error instanceof AggregateError ? [error, ...error.errors] : [error];
  const codes = new Set(held.flatMap(codeOf));
  return codes.size === 0 ? "" : ` [${[...codes].join(", ")}]`;
}

/**
 * An error's `code`, in a list of one, or an empty list when it has none in words.
 * @param error what may carry a code
 */
function codeOf(error: unknown): string[] {
  const code = Error.isError(error) && "code" in error ? error.code : undefined;
  return typeof code === "string" ? [code] : [];
}

/**
 * Returns: `text` with every token-shaped string replaced
 * @param text the text to redact
 */
export function redact(text: string): string {
  const addressed = text.replaceAll(BOT_ADDRESS, () => `/bot${REDACTED}`);
  return withSecretsReplaced(addressed, ({ kept }) => `${kept}${REDACTED}`).replaceAll(LONG_RUN, () => REDACTED);
}

/**
 * One outbound attempt as a ledger line, with every design-mandated field present (null when it does not apply) so a reader never
 * has to distinguish "absent" from "not recorded". `extra` carries what the fold needs: `kind`, `stateHash`, `reminder`, `covers`.
 * @param options the attempt's fields
 * @param options.key the key the attempt is about
 * @param options.provider the provider the attempt went through
 * @param options.status the attempt's status, from STATUS
 * @param options.providerMessageId the provider's id for the message, if it gave one; the line holds `null` without
 * @param options.error the redacted error, if any; the line holds `null` without
 */
export function deliveryLine({ key, provider, status, providerMessageId, error, ...extra }: DeliveryFields) {
  return { key, provider, status, providerMessageId: providerMessageId ?? null, error: error ?? null, ...extra };
}

/**
 * The ledger at a path. Nothing secret-shaped is written: a failed `fetch` quotes the token-bearing URL in its message, so `append` redacts an error at the
 * boundary, whoever forgot to. `now` is injected so a test owns the clock.
 * @param options where the ledger is and the clock it stamps lines with
 * @param options.path the ledger's file
 * @param options.now the clock, in epoch milliseconds
 */
export function createLedger({ path, now }: LedgerOptions): LedgerHandle {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  return {
    path,
    append: (entry) => appendLine({ path, now }, entry),
    read: () => readLedgerLines(path),
  };
}

function appendLine({ path, now }: LedgerOptions, entry: Record<string, unknown>): LedgerLine {
  const line: ParsedLine = { ...entry, ts: new Date(now()).toISOString() };
  if (typeof line.error === "string") line.error = redact(line.error);
  appendFileSync(path, `${JSON.stringify(line)}\n`, { mode: 0o600 });
  return receivedLine(line);
}

/**
 * The line a reader holds for the one `written`: a field written as `null` is left out, so there is one way to say that a field is not there.
 * @param written the line as its file holds it
 */
function receivedLine(written: ParsedLine): LedgerLine {
  const line = withoutNulls(written, Object.keys(written));
  AS_WRITTEN.set(line, written);
  return line;
}

/**
 * `line` as its file holds it, for the few readers that show a line or that tell a `null` from a field left out. A line this ledger did not make is its own.
 * @param line a line `read` or `append` gave
 */
export const asWritten = (line: LedgerLine): WrittenLine => AS_WRITTEN.get(line) ?? line;

export function readLedgerLines(path: string): LedgerLine[] {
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
function parsedLine(text: string, where: string): LedgerLine {
  const parsed = parsedJson(text, where);
  if (!isLedgerLine(parsed)) throw new Error(`${where} is not a ledger line`);
  return receivedLine(parsed);
}

/**
 * Whether a parsed line can be read as one. Only `null` cannot: every field of anything else reads as missing or as written.
 * @param value what the line parsed to
 */
const isLedgerLine = (value: unknown): value is ParsedLine => value !== null;

/**
 * Whether a line is about one key.
 * @param line the ledger line
 */
export const isKeyed = (line: LedgerLine): line is KeyedLine => typeof line.key === "string";

function parsedJson(text: string, where: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`${where} is not JSON`, { cause: error });
  }
}

/**
 * The ledger is also the memory: a core that held "already sent" only in memory would resend the same row after every restart. So there is no second state file to drift
 * from the log, and `foldLedger` rebuilds what the core needs from the lines; an attempt the log does not hold did not happen.
 * @param lines the ledger's lines, oldest first
 */
export function foldLedger(lines: LedgerLine[]): Map<string, KeyRecord> {
  const state = new Map();
  for (const line of lines) applyLine(state, line);
  return state;
}

/**
 * Applies one ledger line. A `digested` line applies the effect of the message it stands in for (the chairman WILL be told, in the
 * digest), so reminders count from the overflow rather than starting over; a digest line then only clears `pending` for the keys it covers.
 * @param state the fold so far, by key
 * @param line the ledger line to apply
 */
export function applyLine(state: Map<string, KeyRecord>, line: LedgerLine) {
  if (line.direction === "in" || !isKeyed(line)) return;
  const at = Date.parse(line.ts);
  if (line.kind === ASKS_LIST_KIND) return;
  if (line.kind === "digest") return applyDigestLine(state, line);
  applyStatus(recordFor(state, line.key), line, at);
}

function applyDigestLine(state: Map<string, KeyRecord>, line: KeyedLine): void {
  if (line.status === STATUS.sent) clearPending(state, line.covers ?? []);
}

function applyStatus(record: KeyRecord, line: KeyedLine, at: number): void {
  switch (line.status) {
    case STATUS.sent:
    case STATUS.digested: { applyNotification(record, line, at); break; }
    case STATUS.failed:
    case STATUS.deferred: { noteUnsent(record, line, at); break; }
    case STATUS.givenUp: { Object.assign(record, { givenUp: true }); break; }
    case STATUS.withdrawn: { Object.assign(record, { open: false, clearedAt: at, pending: null }); break; }
  }
}

const unsentNone = (): Pick<KeyRecord, "failedTries" | "firstUnsentAt" | "lastError"> => ({ failedTries: 0, firstUnsentAt: null, lastError: null });

function applyNotification(record: KeyRecord, line: KeyedLine, at: number): void {
  const pending = line.status === STATUS.digested ? { kind: line.kind, text: line.text ?? line.key, audience: line.audience } : null;
  Object.assign(record, notificationFields(record, line, at), { pending }, unsentNone());
}

/**
 * A failed send counts as a try. A deferred one was not tried, and only starts the clock.
 * @param record the key's record so far
 * @param line the failed or deferred line
 * @param at when the line was written, in epoch milliseconds
 */
function noteUnsent(record: KeyRecord, line: KeyedLine, at: number): void {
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
function notificationFields(record: KeyRecord, line: KeyedLine, at: number): NotificationChange {
  const changed = changedByKind(line, at);
  if (line.status !== STATUS.sent) return changed;
  const messageRefBefore = "messageRef" in changed ? changed.messageRef : record.messageRef;
  return { ...changed, messageRef: line.providerMessageId ?? messageRefBefore };
}

/**
 * What a notification of `line`'s kind, written at `at`, changes: a clearing closes the key, a reminder counts, and anything else opens a new episode. PURE.
 * @param line the notification's ledger line
 * @param at when the line was written, in epoch milliseconds
 */
function changedByKind(line: KeyedLine, at: number): KindChange {
  if (line.kind === "cleared") return { open: false, clearedAt: at };
  if (line.kind === "reminder") return { reminders: line.reminder ?? 0, lastNotifiedAt: at };
  return { open: true, lastNotifiedAt: at, reminders: 0, stateHash: line.stateHash ?? "", messageRef: null };
}

/**
 * Returns when each delivered outbound message went, for the hourly cap to restart from. An ask ticked in place is `sent` (the readers of
 * `kind: "cleared"` look for exactly that) and `edited: true`, and it reached the chairman as a rewrite, not a message: it is not counted.
 * @param lines the ledger's lines
 */
export function deliveredTimestamps(lines: LedgerLine[]): number[] {
  return lines.filter((line) => line.direction !== "in" && line.status === STATUS.sent && line.edited !== true).map((line) => Date.parse(line.ts));
}
