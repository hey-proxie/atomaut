/**
 * (agent-org#1307) WHEN THE CLAUDE ALLOWANCE IS SPENT, CLAUDE WORK PAUSES ACCOUNT-WIDE, AND RESUMES BY ITSELF AT THE RESET.
 *
 * ONE LIMITED SESSION IS THE ACCOUNT LIMITED: a Claude seat whose last reply is the allowance message holds every Claude seat back, because they share
 * one allowance. While the pause holds, the gate claims no row for a Claude spawn, starts no Claude worker or manager, starts no `claude -p` decision
 * run, sends no prompt to a Claude seat, and does not release a claimed row. Codex reviewers, review orders, arming, the merge queue, CI reruns and the
 * release and close-row sweeps go on, as they do in every tick.
 *
 * THE RECORD is `{ limitedUntil, seenOn, text }` per ACCOUNT, in `account-limit.json` beside the canary state. The account is the home directory the seats'
 * transcripts are read from (every seat reads under the same one today, so one account is the whole org; a second account would be a second home). The
 * pause ends by itself at `limitedUntil`; a session refused again after that re-enters with the new reset time.
 *
 * FAIL CLOSED: a record that cannot be read is not the allowance being back, so it holds Claude work until the file is repaired or removed, or the flag is
 * switched off. A flag whose state cannot be read is not a switched-off flag, so a pause already recorded still holds.
 *
 * ONE FLAG, DEFAULT OFF: `gate.accountLimitPause`, switched by `machinery:flag`. Off, nothing is read beyond the flag, nothing is written and nothing is
 * paused, which is the current behaviour. Switching it off is the revert.
 *
 * ENTERING AND LEAVING are each said ONCE, as one line and one record in `account-limit.ndjson`. Nothing is said per tick. The pure transition
 * ({@link nextLimit}) decides which, and the tick writes them. THE TIME IS AN ARGUMENT everywhere, so the rules are pinned without waiting for one.
 */
import { appendFileSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { REVIEWER_STATE_DIR } from "../ticket-mode/seat-prompt/reenqueue-state.ts";
import { ACCOUNT_LIMIT_FILE, UNREADABLE_PAUSE, readAccountLimits, type AccountLimit, type AccountLimits } from "./account-limit-record.ts";

export { ACCOUNT_LIMIT_FILE, ACCOUNT_LIMIT_FLAG, UNREADABLE_RECORD, pausedAt, readAccountLimits, type AccountLimit, type AccountLimits } from "./account-limit-record.ts";
export { pausedNow, accountLimitFlag, pauseRefusal } from "../ticket-mode/seat-prompt/seat-allowance.ts";

/** One line per entering or leaving: the record the chairman's line is written from. */
export const ACCOUNT_LIMIT_LOG = "account-limit.ndjson";
export type LimitEvent = { kind: "enter" | "leave"; account: string; at: number; limitedUntil: number; seenOn: string; text: string; line: string; };
type AccountLimitTick = { say: (line: string) => void; dir?: string; account?: string; };
type NextLimitOptions = { now: number; account?: string; };
type LimitStep = { next: AccountLimit | undefined; events: LimitEvent[]; };

/**
 * The tick's part: the record is moved to what {@link nextLimit} holds, and each entering or leaving is said (`say`) and appended to the log, once.
 * Returns the pause that holds after this tick, or `null`. The record is written only when it changed, so an unchanged tick writes nothing. A record that
 * cannot be read is written over only by a limit seen now; with none seen, the file is left as it is and the pause holds.
 * @param seen the limit a Claude session shows now, or `null` when none does
 * @param now the instant, in milliseconds, the tick is judged at
 * @param options what the tick says, and the state directory and home directory it reads and writes
 * @param options.say receives the one line said for each entering or leaving
 * @param options.dir the state directory holding the record and its log
 * @param options.account the home directory whose record is read and written
 */
export function tickAccountLimit(seen: AccountLimit | null, now: number, options: AccountLimitTick): AccountLimit | null {
  const { say, dir = REVIEWER_STATE_DIR, account = homedir() } = options;
  const path = join(dir, ACCOUNT_LIMIT_FILE);
  const limits = readAccountLimits(path);
  const held = limits?.[account];
  const { next, events } = nextLimit(held, seen, { now, account });
  if (limits === null && next === undefined) return UNREADABLE_PAUSE;
  if (JSON.stringify(next) !== JSON.stringify(held)) writeAccountPause({ path, limits, account, next });
  logAndSayEvents(events, dir, say);
  return next ?? null;
}

function writeAccountPause(write: { path: string; limits: AccountLimits | null; account: string; next: AccountLimit | undefined; }): void {
  const written: AccountLimits = { ...(write.limits ?? {}) };
  if (write.next === undefined) delete written[write.account];
  else written[write.account] = write.next;
  writeAccountLimits(write.path, written);
}

function logAndSayEvents(events: LimitEvent[], dir: string, say: (line: string) => void): void {
  for (const event of events) {
    appendFileSync(accountLimitLogPath(dir), `${JSON.stringify({ ...event, at: new Date(event.at).toISOString() })}\n`);
    say(event.line);
  }
}

/**
 * The state directory's log of entering and leaving, appended to by the tick.
 * @param dir the state directory the log is in
 */
export function accountLimitLogPath(dir: string = REVIEWER_STATE_DIR): string {
  return join(dir, ACCOUNT_LIMIT_LOG);
}

/**
 * Written whole, to a sibling file renamed into place, so a reader never sees half a record.
 * @param path the record file to write
 * @param limits the whole record, every account's pause, to write
 */
export function writeAccountLimits(path: string, limits: AccountLimits): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(limits, null, 2)}\n`);
  renameSync(tmp, path);
}

/**
 * THE TRANSITION, pure. `prev` is the record held, `seen` is the limit a Claude session shows NOW (or `null`), and the result is the record to hold and
 * what is said about it:
 *  - a pause already holding is EXTENDED silently by a newer reset, and a session still showing the old message says nothing (no per-tick line);
 *  - a limit seen with no pause holding is ENTERED, and a record whose reset has passed is LEFT first when a new limit replaces it (refused again);
 *  - no limit seen and a pause still holding keeps it, silently, until its reset (the session that spent it may have gone);
 *  - a record whose reset has passed, with no limit seen, is LEFT once and the record is dropped.
 * A limit whose reset has passed is no limit, so a session still showing the old message is not a new pause.
 * @param prev the record held for the account, or `undefined`
 * @param seen the limit a Claude session shows now, or `null`
 * @param options the instant and the account the transition is judged for
 * @param options.now the instant, in milliseconds, the transition is judged at
 * @param options.account the account the record is for
 */
export function nextLimit(prev: AccountLimit | undefined, seen: AccountLimit | null, options: NextLimitOptions): LimitStep {
  const { now, account = homedir() } = options;
  const holding = prev !== undefined && prev.limitedUntil > now;
  const live = seen !== null && seen.limitedUntil > now ? seen : null;
  if (live !== null) {
    if (holding) return { next: prev.limitedUntil >= live.limitedUntil ? prev : live, events: [] };
    return { next: live, events: [...(prev === undefined ? [] : [leaveEvent(prev, account, now)]), enterEvent(live, account, now)] };
  }
  if (prev === undefined) return { next: undefined, events: [] };
  if (holding) return { next: prev, events: [] };
  return { next: undefined, events: [leaveEvent(prev, account, now)] };
}

function leaveEvent(limit: AccountLimit, account: string, at: number): LimitEvent {
  const line = `Claude allowance is back (the pause that began on "${limit.seenOn}" ended at ${new Date(limit.limitedUntil).toISOString()}): Claude work resumes.`;
  return { kind: "leave", account, at, limitedUntil: limit.limitedUntil, seenOn: limit.seenOn, text: limit.text, line };
}

function enterEvent(limit: AccountLimit, account: string, at: number): LimitEvent {
  const line = `Claude allowance spent on "${limit.seenOn}" until ${new Date(limit.limitedUntil).toISOString()}: Claude work is paused `
    + "account-wide; Codex reviews and merges go on, and Claude work resumes by itself at that reset.";
  return { kind: "enter", account, at, limitedUntil: limit.limitedUntil, seenOn: limit.seenOn, text: limit.text, line };
}
