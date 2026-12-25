// @ts-check
/**
 * WHO SPENT AN ACCOUNT'S LAST HOUR, as the sentence `api-pool-low` appends.
 */

import { PERCENT } from "./pool-alarms.ts";
import { readFileSync } from "node:fs";
import type { LedgerEntry } from "./index.types.ts";
import { parseLedger, HOUR_MS } from "./parse-ledger.ts";
import { settle, points } from "./settle-points.ts";
import { topCallers } from "./top-callers.ts";

const APP_LOGIN = /^(.+)\[bot\]$/;

/**
 * @param login the login to test, such as `a11ign-scheduler[bot]`
 * @returns true for an App installation's login (`<slug>[bot]`), which no ledger line is written under
 */
export const isAppLogin = (login: string): boolean => APP_LOGIN.test(login);

/** `used` is the pool's own used points (`limit - remaining`, agent-org#1420), when the caller has them; the sentence states them beside the ledger's total. */
type SpenderQuestion = { ledgers: readonly string[]; login: string; appRoles?: readonly string[]; now?: number; read?: (path: string) => string; used?: number };

type Counted = { read: number; shared: number; floor: number; unplaced: number; };

/** Under this share of the pool's used points the ledger is said to be short of the spender (agent-org#1420). */
const ACCOUNTED_FLOOR = 0.9;

/**
 * The sentence `api-pool-low` appends: who spent the account's last hour, from the ledger beside the config the call ran under. A ledger that is absent or unreadable is
 * `null`, not a guess: the caller leaves the detail as it was. ONE ledger and an ordinary account; `spenderPhraseFor` is the form that reads an App.
 * @param ledgerPath the account's ledger file
 * @param account the account whose last hour is read
 * @param [options] the clock and the ledger reader, when a test gives its own
 * @param [options.now] the clock the hour is read at
 * @param [options.read] how a ledger's text is read, from disk by default
 */
export function spenderPhrase(ledgerPath: string, account: string, options: { now?: number; read?: (path: string) => string } = {}) {
  const { now = Date.now(), read = (path: string) => readFileSync(path, "utf8") } = options;
  return spenderPhraseFor({ ledgers: [ledgerPath], login: account, now, read });
}

/**
 * (#4916) The sentence `api-pool-low` appends for ONE pool's login, read from EVERY ledger the identity's calls may be written to (the workers', the leads' and the
 * reviewer's config directories each hold their own, and a role's calls land in the directory of whichever session made them). "No graphql point is recorded" is
 * said ONLY when every ledger named was read; one that could not be makes the reading UNREADABLE, since an unread directory may hold the spend. `null` is "no ledger
 * could be read at all", which the caller words.
 * @param given the question: the ledgers to read for the login, and the pool's figures
 * @param given.ledgers the ledger files the identity's calls may be written to
 * @param given.login the login the pool's headers report
 * @param given.appRoles the roles `host.json` declares as `github-apps`, none by default
 * @param given.now the clock the hour is read at, `Date.now()` by default
 * @param given.read how a ledger's text is read, from disk by default
 * @param given.used the pool's own used points, when the caller has them
 */
export function spenderPhraseFor({ ledgers, login, appRoles = [], now = Date.now(), read = (path) => readFileSync(path, "utf8"), used }: SpenderQuestion): string | null {
  const account = ledgerAccountOf(login, appRoles);
  if (account === null) return `${login} is an App no declared role owns (declared: ${appRoles.join(", ") || "none"}), so its spender is UNREADABLE`;
  const { entries, unread } = readLedgers(ledgers, read);
  if (unread.length === new Set(ledgers).size) return null;
  const as = account === login ? "" : `, read from ${account} ledger lines`;
  const top = topSpender(entries, { account, now });
  if (top === null) return spenderNotRecorded(login, unread);
  const short = unread.length === 0 ? "" : ` (${unread.join(", ")} could not be read, so this is a floor)`;
  return `${login}'s last hour (${spendBasisOf(top.total, top.counted)}${as}${usedClause(top.total, used)}): top caller ${top.caller} [${top.command}], ${top.points} points (${Math.round(top.share * PERCENT)}%)${short}`;
}

function spendBasisOf(total: number, counted: Counted | undefined): string {
  return counted === undefined ? `${total} floor points`
    : `${total} points by the pool's own counter: ${counted.read} read off it, ${counted.shared} shared between calls it was not read for, ${counted.floor} floor`
      + `${counted.unplaced > 0 ? `, and ${counted.unplaced} more that no ledgered call accounts for` : ""}`;
}

function spenderNotRecorded(login: string, unread: string[]): string {
  return unread.length === 0 ? `no graphql point is recorded for ${login} in the last hour`
    : `no graphql point is recorded for ${login} in the ledgers that were read, and ${unread.join(", ")} could not be read, so the spender is UNREADABLE`;
}

/**
 * (#4148) WHO SPENT THE LAST HOUR: the caller with the most points in the window ending at `now`, as the line `api-pool-low` quotes. Names the SCRIPT, never the
 * pid; a window with no points says so rather than naming a caller of nothing.
 * (agent-org#1395) `counted` is how `total` was arrived at when the pool's counter was read for any line in the window (`settle`): the points the counter said a call
 * spent (`read`), the points shared between calls it could not be read for (`shared`), the floor of the calls after the last reading (`floor`), and the movement no
 * call accounts for (`unplaced`). It is absent for a window with no counter reading, which is a floor and says so.
 * A window with any line that carries the pool's counter is counted, even when no line in it needed settling.
 * @param entries the ledger's lines, as `parseLedger` read them
 * @param where the window and the account and resource it counts
 * @param where.account the account whose calls are counted, every account when none is given
 * @param where.resource the resource whose points are counted, `graphql` by default
 * @param where.now the time the window ends at, in epoch ms, `Date.now()` by default
 * @param where.windowMs how long the window is, an hour by default
 */
export function topSpender(entries: LedgerEntry[], { account, resource = "graphql", now = Date.now(), windowMs = HOUR_MS }: { account?: string; resource?: string; now?: number; windowMs?: number; } = {}): { caller: string; command: string; points: number; share: number; total: number; counted?: { read: number; shared: number; floor: number; unplaced: number; }; } | null {
  const inWindow = linesInWindow(entries, now, windowMs);
  const total = topCallers(inWindow, { account, resource, limit: Number.MAX_SAFE_INTEGER }).reduce((sum, r) => sum + r.points, 0);
  const [top] = topCallers(inWindow, { account, resource, limit: 1 });
  if (top === undefined || top.points === 0) return null;
  const spent = inWindow.filter((e) => (account === undefined || e.account === account) && e.resource.replace(/\?$/, "") === resource);
  const counted = countedPointsOf(spent);
  return { caller: top.caller, command: top.command, points: top.points, share: top.points / total, total, ...(counted === undefined ? {} : { counted }) };
}

function linesInWindow(entries: LedgerEntry[], now: number, windowMs: number): LedgerEntry[] {
  return settle(entries).filter((entry) => {
    const at = Date.parse(entry.time);
    return at > now - windowMs && at <= now;
  });
}

function countedPointsOf(spent: LedgerEntry[]): Counted | undefined {
  return spent.some((e) => e.settled !== undefined || e.used !== undefined)
    ? spent.reduce(addCounted, { read: 0, shared: 0, floor: 0, unplaced: 0 })
    : undefined;
}

function addCounted(sum: Counted, entry: LedgerEntry): Counted {
  const countsAsRead = entry.settled === "read" || (entry.settled === undefined && entry.cost !== null);
  return {
    read: sum.read + (countsAsRead ? points(entry) : 0),
    shared: sum.shared + (entry.settled === "shared" ? points(entry) : 0),
    floor: sum.floor + (entry.settled === undefined && entry.cost === null ? points(entry) : 0),
    unplaced: sum.unplaced + (entry.unplaced ?? 0),
  };
}

/**
 * (#4916) THE NAME A POOL'S LOGIN IS LEDGERED UNDER. An account's calls are written under its own login, but `plugins/github/wrapper/gh` writes an App's under `app:<role>`
 * (the role's token, not a name GitHub gave it), so the login a pool's headers report (`a11ign-scheduler[bot]`) never equals a ledger account and every
 * App pool read as spent by nobody. `appRoles` is the roles `host.json` declares as `github-apps`. THE DECLARATION HOLDS NO SLUG (only `appId`, `keyPath`
 * and `installationId`), so the slug is matched to the role it names: the slug IS the role, or ends `-<role>` (`a11ign-scheduler` for `scheduler`).
 * @param login the login a pool's headers report, such as `a11ign-scheduler[bot]`
 * @param appRoles the roles `host.json` declares as `github-apps`
 * @returns the ledger account; `null` for an App no declared role owns, which is an unknown and never "nobody spent it"
 */
export function ledgerAccountOf(login: string, appRoles: readonly string[]): string | null {
  const slug = APP_LOGIN.exec(login)?.[1];
  if (slug === undefined) return login;
  const owner = appRoles.find((role) => slug === role || slug.endsWith(`-${role}`));
  return owner === undefined ? null : `app:${owner}`;
}

/**
 * Each distinct path is read once, so a ledger named twice is not counted twice. A path that cannot be read is named in the sentence, so the reader knows which directory the reading is short of.
 * @param paths the ledger files to read
 * @param read how a file's text is read
 * @returns the lines of every ledger that was read, and the paths that could not be
 */
function readLedgers(paths: readonly string[], read: (path: string) => string): { entries: LedgerEntry[]; unread: string[]; } {
  const entries: LedgerEntry[] = [];
  const unread: string[] = [];
  for (const path of new Set(paths)) {
    try {
      entries.push(...parseLedger(read(path)));
    } catch {
      unread.push(path);
    }
  }
  return { entries, unread };
}

/**
 * (agent-org#1420) THE LEDGER'S TOTAL BESIDE THE POOL'S OWN COUNT: `used` is what the pool says it spent, `total` what the ledger accounts for, and the share is stated rather
 * than left to a reader to compute. Under 90% the sentence says the rest was spent by calls this ledger does not hold. The last hour of the ledger is not the pool's
 * window, so a share over 100% is possible and is printed as it is. Nothing is said for a pool with no used points: `used` of 0 is no divisor.
 * @param total the points the ledger accounts for in its last hour
 * @param used the pool's own used points, when the caller has them
 * @returns empty, or `; the pool's own used points are N and the ledger accounts for P% of them ...`
 */
function usedClause(total: number, used: number | undefined): string {
  if (used === undefined || !(used > 0)) return "";
  const share = total / used;
  return `; the pool's own used points are ${used} and the ledger accounts for ${Math.round(share * PERCENT)}% of them`
    + `${share < ACCOUNTED_FLOOR ? `, under ${Math.round(ACCOUNTED_FLOOR * PERCENT)}%, so ${used - total} points were spent by calls this ledger does not hold` : ""}`;
}
