/**
 * The account pause record, read in one place by the gate (`account-limit.ts`) and by the canary (`org-health.ts`).
 * It imports `node:*` only, on purpose: `account-limit.ts` reaches the work gate and the gate reaches `org-health.ts`, so a back-import would make a cycle that breaks the messaging tools' import graph.
 */
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import type { AccountLimit, AccountLimits } from "./account-limit-record.types.ts";

export type { AccountLimit, AccountLimits } from "./account-limit-record.types.ts";

export const ACCOUNT_LIMIT_FLAG = "gate.accountLimitPause";
/** The record of each account's pause, keyed by account. */
export const ACCOUNT_LIMIT_FILE = "account-limit.json";
/** The `seenOn` of a pause held because the record cannot be read. It is never written: it holds until the file is repaired, or the flag is switched off. */
export const UNREADABLE_RECORD = "unreadable record";

/** The pause held while the record cannot be read: no end, so it holds until the file is repaired or the flag is switched off. */
export const UNREADABLE_PAUSE: AccountLimit = { limitedUntil: Infinity, seenOn: UNREADABLE_RECORD, text: `${ACCOUNT_LIMIT_FILE} cannot be read` };

/**
 * The pause the record in `directory` holds at `now`, with the flag not read: the one reader both the gate and the canary use.
 * A record that cannot be read is not the allowance being back, so it holds {@link UNREADABLE_PAUSE} until the file is repaired or removed.
 * @param now the time the pause is checked at
 * @param directory the directory holding `account-limit.json`
 * @param account the account the record is keyed by, the home directory by default
 */
export function pauseRecorded(now: number, directory: string, account: string = homedir()): AccountLimit | null {
  const limits = readAccountLimits(join(directory, ACCOUNT_LIMIT_FILE));
  if (limits === null) return UNREADABLE_PAUSE;
  return pausedAt(limits, now, account);
}

/**
 * The pause that holds at `now` for an account, or `null`: a record whose reset has passed holds nothing.
 * @param limits the records held, keyed by account
 * @param now the time the pause is checked at
 * @param account the account to read, the home directory by default
 */
export function pausedAt(limits: AccountLimits, now: number, account: string = homedir()): AccountLimit | null {
  const limit = limits[account];
  return limit !== undefined && limit.limitedUntil > now ? limit : null;
}

/**
 * The records held, keyed by account: `{}` when there is no file. `null` when the file cannot be read or is not a record, which is NOT the same as no
 * pause: the caller holds Claude work (see {@link pauseRecorded}).
 * @param path the `account-limit.json` file to read
 */
export function readAccountLimits(path: string): AccountLimits | null {
  if (!existsSync(path)) return {};
  return parsedLimits(path);
}

function parsedLimits(path: string): AccountLimits | null {
  try {
    return limitsIn(JSON.parse(readFileSync(path, "utf8")));
  } catch {
    return null;
  }
}

function limitsIn(parsed: unknown): AccountLimits | null {
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  return Object.values(parsed).every(isLimit) ? parsed as AccountLimits : null;
}

function isLimit(value: unknown): value is AccountLimit {
  const limit = value as AccountLimit;
  return typeof limit === "object" && limit !== null && Number.isFinite(limit.limitedUntil) && typeof limit.seenOn === "string" && typeof limit.text === "string";
}
