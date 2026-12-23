// @ts-check
/** The one way the board's unattended posters write on a ticket (HEY-272). A ticket the tracker says it does not have is tried {@link GONE_AFTER} times, recorded as gone, and then left alone by every poster, after a restart too. Only an error with the `ticketMissing` marker counts (tracker contract, `TicketMissing`): every other failure is thrown on and tried again as before, and core never reads the message. */

import { attempt, messageOf } from "../../lib/attempt.ts";
import type { TicketMissing } from "../../plugins/contracts/tracker.ts";
import { GONE_AFTER, loadMissing, saveMissing, type MissingFile } from "./record.ts";

/** Where the record is, the clock, and where a line is said. */
export type Guard = Readonly<{ path: string; now: () => number; log: (line: string) => void }>;

/** What a guarded write answers when the ticket counts as gone and nothing was, or could be, written. */
export const GONE = "gone";

/** What a guarded write answers: the write's own answer, or {@link GONE}. */
export type Written<T> = Readonly<{ answer: T }> | typeof GONE;

/** The records that could not be read and have been said so, by path. */
const unreadable = new Set<string>();

const isTicketMissing = (error: unknown): error is TicketMissing => error instanceof Error && (error as { ticketMissing?: unknown }).ticketMissing === true;

/** {@link writeOnTicket} for a comment, `post`ed on the ticket `key` under `guard`, which answers only whether it was posted. */
export async function postOnTicket(guard: Guard, key: string, post: () => Promise<unknown>): Promise<"posted" | typeof GONE> {
  return (await writeOnTicket(guard, key, post)) === GONE ? GONE : "posted";
}

/**
 * Run `write` on the ticket `key` under `guard`, and answer what it answered; {@link GONE} with no call once the ticket counts as gone, and in place of the refusal that makes it so. Every other failure is thrown as `write` threw it.
 */
export async function writeOnTicket<T>(guard: Guard, key: string, write: () => Promise<T>): Promise<Written<T>> {
  return isGone(guard, key) ? GONE : tryWrite(guard, key, write);
}

/** {@link writeOnTicket}'s call of `write`, for a ticket `key` that does not count as gone under `guard`: its success clears the record, and its refusal for want of the ticket is counted. */
async function tryWrite<T>(guard: Guard, key: string, write: () => Promise<T>): Promise<Written<T>> {
  try {
    const answer = await write();
    return written(guard, key, answer);
  } catch (err) {
    if (isTicketMissing(err) && countRefusal(guard, key, err)) return GONE;
    throw err;
  }
}

/** The `answer` of a write on `key` that succeeded, with what `guard` has recorded of the ticket dropped. */
function written<T>(guard: Guard, key: string, answer: T): Written<T> {
  forgetMissing(guard, key);
  return { answer };
}

/** Whether the ticket `key` counts as gone under `guard`, so nothing need be prepared for a post on it. */
export const isGone = (guard: Guard, key: string): boolean => read(guard)?.tickets[key]?.goneAt !== undefined;

/** Drop what `guard` has recorded of `key`: a write on it succeeded, so the tracker has it. */
export function forgetMissing(guard: Guard, key: string): void {
  const file = read(guard);
  if (file?.tickets[key] === undefined) return;
  const tickets = Object.fromEntries(Object.entries(file.tickets).filter(([each]) => each !== key));
  save(guard, { tickets });
}

/** Count one more refusal of `key` in `guard`'s record, for the tracker's `error`, answering whether the ticket now counts as gone. */
function countRefusal(guard: Guard, key: string, error: Error): boolean {
  const file = read(guard);
  if (file === null) return false;
  const was = file.tickets[key];
  if (was?.goneAt !== undefined) return true;
  const refusals = (was?.refusals ?? 0) + 1;
  const gone = refusals >= GONE_AFTER;
  const ticket = gone ? { refusals, goneAt: new Date(guard.now()).toISOString(), said: error.message } : { refusals };
  save(guard, { tickets: { ...file.tickets, [key]: ticket } });
  if (gone) guard.log(`${key}: the tracker refused ${refusals} times with no such ticket (${error.message}), so the board posts on it no more`);
  return gone;
}

/** The record at `guard`'s path, or null when it cannot be read: said once, and the board then writes as it would with no record, leaving the file as it is. */
function read(guard: Guard): MissingFile | null {
  const file = attempt(() => loadMissing(guard.path));
  if (file.ok) {
    unreadable.delete(guard.path);
    return file.value;
  }
  sayUnreadable(guard, file.error);
  return null;
}

/** Say once, on `log`, that the record at `path` cannot be read, for `error`. */
function sayUnreadable({ path, log }: Guard, error: unknown): void {
  if (unreadable.has(path)) return;
  unreadable.add(path);
  log(`${path} cannot be read (${messageOf(error)}), so the board posts on every ticket as if none were recorded as gone`);
}

/** Save `file` as the record at `path`; a disk that refuses it is said on `log`, and never undoes or repeats the write on the ticket. */
function save({ path, log }: Guard, file: MissingFile): void {
  const saved = attempt(() => saveMissing(path, file));
  if (!saved.ok) log(`${path} could not be written: ${messageOf(saved.error)}`);
}
