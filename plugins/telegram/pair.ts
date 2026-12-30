/**
 * The chairman's ids are written only by this pairing: they are personal data and this repository is public, so nobody types them anywhere.
 */

import { closeSync, mkdirSync, openSync, renameSync, unlinkSync, writeSync } from "node:fs";
import { dirname } from "node:path";

import type { Attempting, ChairmanIds, ClockSource, PairedResult, PairingOptions, PairingResult, Polled, TemporaryFile, UnpairedResult } from "./pair.types.ts";
import { createPairingSession, generateCode, judgeBatch, PAIRING_TTL_MS, REFUSAL } from "./pair/pairing-session.ts";
import { nextOffset, updatesFrom } from "./pair/updates.ts";
import { TELEGRAM_API } from "./send/bot-api.ts";

const LONG_POLL_SECONDS = 25;
const EMPTY_BATCH_PAUSE_MS = 1000;
const MS_PER_SECOND = 1000;
const CHAIRMAN_FILE_MODE = 0o600;
const CHAIRMAN_DIRECTORY_MODE = 0o700;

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

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => { setTimeout(resolve, ms); });
}

function defaultPrint(line: string) {
  process.stdout.write(`${line}\n`);
}
