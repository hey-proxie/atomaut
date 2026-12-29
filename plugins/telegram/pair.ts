/**
 * The chairman's ids are written only by this pairing: they are personal data and this repository is public, so nobody types them anywhere.
 */

import { randomInt, timingSafeEqual } from "node:crypto";
import { closeSync, mkdirSync, openSync, renameSync, unlinkSync, writeSync } from "node:fs";
import { dirname } from "node:path";

import type { Secret } from "../../src/messaging/providers/secret.types.ts";
import type { LinePrinter } from "./index.types.ts";
import type { Attempting, AttemptRun, ChairmanIds, ClockSource, GetUpdatesInput, MessageParts, PairedResult, PairingOptions, PairingResult, PairingSession, Polled, SessionOptions, SessionVerdict, TemporaryFile, UnpairedResult, UpdatesFromOptions, UpdatesPoll } from "./pair.types.ts";
import { TELEGRAM_API } from "./send/bot-api.ts";
import type { RawUpdate, TelegramBody } from "./wire.types.ts";


export const PAIRING_TTL_MS = 10 * 60 * 1000;
const CODE_LENGTH = 10;
/** No `0 O 1 I L`: a code is read off a terminal and typed on a phone. 31 symbols over 10 places is about 49 bits. */
const CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
const LONG_POLL_SECONDS = 25;
const EMPTY_BATCH_PAUSE_MS = 1000;
const MS_PER_SECOND = 1000;
const CHAIRMAN_FILE_MODE = 0o600;
const CHAIRMAN_DIRECTORY_MODE = 0o700;
const PAIR_COMMAND = /^\/pair(?:@\w+)?[ \t]+(\S+)[ \t]*$/;

export const REFUSAL = Object.freeze({
  expired: "the code has expired",
  used: "the code was already used",
  wrong: "the code is wrong",
  notPrivate: "the message was not sent in a private chat with the bot",
  malformed: "the update names no sender or chat",
});

/**
 * Whole seconds to long-poll for: the pairing window may end sooner than a full poll.
 * @param untilMs when the pairing window ends, in epoch milliseconds
 * @param nowMs the current time, in epoch milliseconds
 */
const pollSeconds = (untilMs: number, nowMs: number): number => Math.max(1, Math.min(LONG_POLL_SECONDS, Math.ceil((untilMs - nowMs) / MS_PER_SECOND)));

export async function runPairing(options: PairingOptions): Promise<PairingResult> {
  const attempting = startPairing(options);
  let polled: Polled = { paired: null, offset: undefined };
  while (polled.paired === null && !attempting.session.expired() && attempting.signal?.aborted !== true) polled = await pollForCode(attempting, polled.offset);
  if (polled.paired !== null) return recordPairing(attempting, polled.paired, polled.offset);
  return endUnpaired(attempting);
}

function startPairing(options: Parameters<typeof runPairing>[0]): Attempting {
  const { token, chairmanFile, fetch: fetchImpl = globalThis.fetch, now = Date.now, sleep = defaultSleep, print = defaultPrint,
    code = generateCode(), ttlMs = PAIRING_TTL_MS, apiBase = TELEGRAM_API, signal, redactingFetch } = options;
  const session = createPairingSession({ code, now, ttlMs });
  const getUpdates = updatesFrom({ token, fetch: fetchImpl, apiBase, signal, redactingFetch });
  print(`Send this to your bot within ${Math.round(ttlMs / (MS_PER_SECOND * 60))} minutes, from your own private chat with it:\n\n  /pair ${code}\n`);
  return { session, getUpdates, chairmanFile, now, sleep, print, signal };
}

function endUnpaired({ session, print }: Attempting): UnpairedResult {
  const reason = session.expired() ? REFUSAL.expired : "pairing was cancelled";
  print(`pairing ended: ${reason}; nothing was written`);
  return { paired: false, reason };
}

/**
 * One poll from `offset` by `getUpdates`, its codes judged by the `session` and said with `print`. An empty one is waited out with `sleep`; `now` says how long to poll.
 * @param attempting the state of this pairing's polls
 * @param attempting.session the pairing's code and its expiry
 * @param attempting.getUpdates fetches the updates from Telegram
 * @param attempting.now the current time, in epoch milliseconds
 * @param attempting.sleep waits, in milliseconds
 * @param attempting.print writes a line for the chairman
 * @param offset the update offset to poll from, or undefined for the first poll
 */
async function pollForCode({ session, getUpdates, now, sleep, print }: Attempting, offset: number | undefined): Promise<Polled> {
  const batch = await getUpdates(offset, pollSeconds(session.expiresAt, now()));
  if (batch.length === 0) await sleep(EMPTY_BATCH_PAUSE_MS);
  const seen = nextOffset(batch, offset);
  return { paired: judgeBatch(batch, session, print), offset: seen };
}

/**
 * Writes who `paired` to the `chairmanFile`, confirms up to `offset` with `getUpdates`, and says so with `print`; `now` dates the file.
 * The confirming call keeps the `/pair` message from being handed again to the listener that polls this bot next.
 * @param attempting the state of this pairing
 * @param attempting.getUpdates fetches the updates from Telegram
 * @param attempting.chairmanFile the file the ids are written to
 * @param attempting.now the current time, in epoch milliseconds
 * @param attempting.print writes a line for the chairman
 * @param paired the user and chat that proved the code
 * @param paired.userId the Telegram user id of the chairman
 * @param paired.chatId the Telegram id of the chairman's private chat
 * @param offset the update offset to confirm up to
 */
async function recordPairing({ getUpdates, chairmanFile, now, print }: Attempting, paired: ChairmanIds, offset: number | undefined): Promise<PairedResult> {
  writeChairmanFile(chairmanFile, paired, { now });
  await getUpdates(offset, 0);
  print(`paired: ${chairmanFile} written (mode 0600)`);
  return { paired: true, ...paired };
}

/**
 * ONE pairing attempt's state: the code, when it dies, and whether it has been spent. PURE but for the injected clock.
 * An expired or used-up session refuses before the code is compared, so a late guess learns that the code expired, never that it is close.
 * Anything that is not somebody sending the bot `/pair <code>` is none of pairing's business, and is not worth a line of output.
 * @param options the code, the clock and the lifetime of this attempt
 * @param options.code the code the chairman was shown
 * @param options.now returns the current time, in epoch milliseconds
 * @param options.ttlMs how long the code lives, in milliseconds
 */
export function createPairingSession({ code, now, ttlMs = PAIRING_TTL_MS }: SessionOptions): PairingSession {
  if (typeof code !== "string" || code === "") throw new TypeError("a pairing code is a non-empty string");
  const expiresAt = now() + ttlMs;
  let isSpent = false;
  return {
    code,
    expiresAt,
    expired: () => now() >= expiresAt,
    attempt: (update) => judgeAttempt({ update, code, expiresAt, now, isSpent: () => isSpent, markSpent: () => { isSpent = true; } }),
  };
}

function judgeAttempt({ update, code, expiresAt, now, isSpent, markSpent }: AttemptRun): SessionVerdict {
  const parts = messageParts(update);
  const guess = parts?.text.match(PAIR_COMMAND)?.[1];
  if (parts === null || guess === undefined) return { outcome: "ignored" };
  if (parts.chatType !== "private") return { outcome: "refused", reason: REFUSAL.notPrivate };
  if (now() >= expiresAt) return { outcome: "refused", reason: REFUSAL.expired };
  if (isSpent()) return { outcome: "refused", reason: REFUSAL.used };
  if (!isSameCode(guess, code)) return { outcome: "refused", reason: REFUSAL.wrong };
  markSpent();
  return { outcome: "paired", userId: parts.userId, chatId: parts.chatId };
}

/**
 * The parts pairing reads, or null when it is not a message.
 * @param update one update from Telegram, as `getUpdates` returns it
 */
function messageParts(update: unknown): MessageParts | null {
  const message = isRawUpdate(update) ? update.message : undefined;
  const userId = message?.from?.id;
  const chatId = message?.chat?.id;
  if (!Number.isSafeInteger(userId) || !Number.isSafeInteger(chatId)) return null;
  return { userId: Number(userId), chatId: Number(chatId), chatType: String(message?.chat?.type), text: typeof message?.text === "string" ? message.text : "" };
}

/**
 * Equal, without the time telling how many leading characters matched.
 * @param left the code the person sent
 * @param right the code the session holds
 */
function isSameCode(left: string, right: string): boolean {
  const leftBytes = Buffer.from(left);
  const rightBytes = Buffer.from(right);
  return leftBytes.length === rightBytes.length && timingSafeEqual(leftBytes, rightBytes);
}

/**
 * Hands each update of a batch to the session, in order, so two correct codes in one batch pair the first and refuse the second.
 * Returns who proved the code, if anyone did.
 * @param batch the updates to judge, in order
 * @param session the pairing's session, which judges each update
 * @param print writes a line for the chairman
 */
function judgeBatch(batch: unknown[], session: PairingSession, print: LinePrinter): ChairmanIds | null {
  let paired: ChairmanIds | null = null;
  for (const update of batch) paired = judgeUpdate(update, session, print) ?? paired;
  return paired;
}

/**
 * Hands one `update` to the `session`, says a refusal with `print`, and returns who it paired, if it did.
 * A refusal goes to the chairman's shell only and the bot never answers a stranger, so it is no oracle for a guess.
 * @param update one update from Telegram
 * @param session the pairing's session, which judges the update
 * @param print writes a line for the chairman
 */
function judgeUpdate(update: unknown, session: PairingSession, print: LinePrinter): ChairmanIds | null {
  const verdict = session.attempt(update);
  if (verdict.outcome === "refused") print(`pairing refused: ${verdict.reason}; nothing was written`);
  return verdict.outcome === "paired" ? { userId: verdict.userId, chatId: verdict.chatId } : null;
}

/**
 * There is an update to read: every entry but `null` and `undefined`, whose fields could not be asked for.
 * @param update one entry of what Telegram answered
 */
const isRawUpdate = (update: unknown): update is RawUpdate => update !== null && update !== undefined;

/**
 * The offset that confirms everything seen so far.
 * @param batch the updates polled so far
 * @param offset the offset the poll started from
 */
function nextOffset(batch: unknown[], offset: number | undefined): number | undefined {
  let next = offset;
  for (const update of batch) next = Math.max(next ?? 0, updateIdOf(update) + 1);
  return next;
}

/**
 * The id of an update, `NaN` when it names none.
 * @param update one update from Telegram
 * @throws {TypeError} when the entry is no update at all
 */
function updateIdOf(update: unknown): number {
  if (!isRawUpdate(update)) throw new TypeError(`telegram getUpdates answered ${String(update)} as an update`);
  return Number(update.update_id);
}

/**
 * One `getUpdates` call.
 * @param given the Telegram access the polls use
 * @param given.token the bot's token, kept secret
 * @param given.fetch the fetch the polls use
 * @param given.apiBase the address of the Telegram API
 * @param given.signal the signal that cancels a poll, if any
 * @param given.redactingFetch wraps fetch so the token is redacted from what it reports
 */
function updatesFrom({ token, fetch: fetchImpl, apiBase, signal, redactingFetch }: UpdatesFromOptions): UpdatesPoll {
  const guarded = redactingFetch(fetchImpl, token);
  return (offset, timeoutSeconds) => fetchUpdates({ guarded, token, apiBase, signal, offset, timeoutSeconds });
}

/**
 * One `getUpdates` call through `guarded`: the updates Telegram answered with, or a failure that names no token.
 * @param given the call's fetch, token, API address, cancelling signal, offset and time limit
 * @param given.guarded the guarded fetch the call goes through
 * @param given.token the bot's token
 * @param given.apiBase the Bot API's base address
 * @param given.signal the signal that cancels the call
 * @param given.offset the update offset to ask from
 * @param given.timeoutSeconds how long Telegram holds the poll open
 */
async function fetchUpdates({ guarded, token, apiBase, signal, offset, timeoutSeconds }: GetUpdatesInput): Promise<unknown[]> {
  const body = { timeout: timeoutSeconds, allowed_updates: ["message"], ...(offset !== undefined && { offset }) };
  const response = await guarded(`${apiBase}/bot${token.reveal()}/getUpdates`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal,
  });
  const parsed = await jsonOrEmpty(response);
  if (response.ok && parsed.ok === true && Array.isArray(parsed.result)) return parsed.result;
  throw getUpdatesError(token, response.status, parsed);
}

const isBody = (body: unknown): body is TelegramBody => body !== null && typeof body === "object";

/**
 * The JSON body of an answer, or `{}` when there is none to read.
 * @param response the answer to read
 */
async function jsonOrEmpty(response: Response): Promise<TelegramBody> {
  try {
    const body: unknown = await response.json();
    return isBody(body) ? body : {};
  } catch {
    return {};
  }
}

function getUpdatesError(token: Secret, status: number, parsed: TelegramBody): Error {
  const hint = status === 409 ? " (another process is polling this bot: stop the listener first)" : "";
  return new Error(token.scrub(`telegram getUpdates failed: ${parsed.error_code ?? status} ${parsed.description ?? "no description"}${hint}`));
}

/**
 * Writes the chairman file at mode 0600 from its first byte.
 * It is written to a temporary name at mode 0600 and renamed into place, so no other user can read the ids and a crash leaves the old file or the whole new one.
 * @param path where the chairman file is written
 * @param ids the paired user and chat
 * @param ids.userId the Telegram user id of the chairman
 * @param ids.chatId the Telegram id of the chairman's private chat
 * @param clock the source of the file's date
 * @param clock.now returns the current time, in epoch milliseconds
 */
export function writeChairmanFile(path: string, { userId, chatId }: ChairmanIds, { now }: ClockSource) {
  mkdirSync(dirname(path), { recursive: true, mode: CHAIRMAN_DIRECTORY_MODE });
  const temporary = `${path}.${process.pid}.tmp`;
  const content = `${JSON.stringify({ userId, chatId, pairedAt: new Date(now()).toISOString() })}\n`;
  const descriptor = openSync(temporary, "wx", CHAIRMAN_FILE_MODE);
  writeOrDiscard({ descriptor, temporary }, content);
  closeSync(descriptor);
  renameSync(temporary, path);
}

/**
 * Writes `content` to the open `file`. When it cannot, the file is closed and removed, and the failure is thrown on.
 * @param file the open file and its temporary name
 * @param content the text to write
 */
function writeOrDiscard(file: TemporaryFile, content: string): void {
  try {
    writeSync(file.descriptor, content);
  } catch (error) {
    discard(file);
    throw error;
  }
}

/**
 * Closes the `descriptor` of a half-written file and removes it from where it is, `temporary`.
 * @param file the half-written file
 * @param file.descriptor the open descriptor to close
 * @param file.temporary the temporary name to remove
 */
function discard({ descriptor, temporary }: TemporaryFile): void {
  closeSync(descriptor);
  unlinkSync(temporary);
}

/** A fresh code from the system's randomness. */
export function generateCode(): string {
  return Array.from({ length: CODE_LENGTH }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("");
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => { setTimeout(resolve, ms); });
}

function defaultPrint(line: string) {
  process.stdout.write(`${line}\n`);
}
