// @ts-check
/**
 * PURE, AND A LEAF: it takes ledger text, the declared roles and the clock and returns roles; the caller reads the files and writes the event.
 */
import { parseLine } from "../gh-ledger/parse-ledger.ts";
import type { GithubRole } from "../host/host-config.ts";
import type { FailureEvent } from "../failures/failure-ledger.types.ts";
import type { LedgerEntry } from "../gh-ledger/index.types.ts";
import type { CountCallInput, LedgerLineInput, LedgerSource, MintFailure, Readings, SilentRole } from "./app-role-silent.types.ts";

/** The failure-ledger class key, an event kind like `main-red` (the ledger's keys are event kinds, not `failure-classes.json`'s row-defect ids). */
export const APP_ROLE_SILENT = "app-role-silent";

/** THE ROW'S FIGURE: a declared role that made calls for this long and never as its app. Named so the test's boundary cases and the caller read one number. */
export const APP_ROLE_SILENT_MINUTES = 10;
export const APP_ROLE_SILENT_MS = APP_ROLE_SILENT_MINUTES * 60_000;

const NO_WORKSPACE = "-";
const INCIDENT_RESOURCE = "incident";
/** The wrapper writes the account of a call that acted as an app as `app:<role>`. */
const APP_ACCOUNT = "app:";
const MINT_COMMAND = "app-token ";
/** The wrapper writes `app-token <role> failed, <outcome>: <reason> (exit <n>)`, and its outcome names no colon, so the split is at the first colon. */
const MINT_CALLER = /^app-token \S+ failed, [^:]*: (.*) \(exit (-?\d+)\)$/;

const mintOf = (entry: LedgerEntry): MintFailure => {
  const shaped = MINT_CALLER.exec(entry.caller);
  return shaped === null ? { at: entry.time, reason: entry.caller, exit: null } : { at: entry.time, reason: shaped[1], exit: Number(shaped[2]) };
};

/**
 * The declared roles that made at least one call in the last `APP_ROLE_SILENT_MINUTES` and none of them as `app:<role>`, in the order they were declared.
 *
 * A role whose mint fails (the shared account answers instead, by design), whose key cannot be read or whose app nobody installed is what this catches. An unreadable ledger gives an empty list, which does not mean every role is fine: the caller reports that on its own channel.
 *
 * WHAT IS NOT A CALL: the wrapper's own `incident` line (a failed mint, command `app-token <role>`) names the app that did not answer, and the call it fell back for is its own line, so
 * counting both would make one call two. A line that does not parse (a half line left by a trim) is skipped, never read as a time.
 *
 * THE MINT'S REASON is read from the same incident lines, which the ledger trim may drop before anyone reads: only the NEWEST one per role is kept, because a newer line is
 * at or after `lastApp` whenever an older one is, so the newest is the only candidate that can qualify.
 * @param ledgers the ledger files read, each with the role its un-app'd workspace calls belong to
 * @param declaredRoles the roles `host.json` declares `github-apps`: a role not in it is never returned, whatever its calls
 * @param now epoch ms
 */
export function appRoleSilent(ledgers: readonly LedgerSource[], declaredRoles: readonly GithubRole[], now: number): SilentRole[] {
  const readings = readLedgers(ledgers, now);
  return declaredRoles.filter((role) => (readings.calls.get(role) ?? 0) > 0 && !readings.appInWindow.has(role))
    .map((role) => silentRoleOf(role, readings));
}

/**
 * The tick's readings of the ledger files, line by line. A line that does not parse (a half line left by a trim) is skipped, never read as a time. An incident line names the app that
 * did not answer and its newest mint per role is kept; a call in the window is counted for the role it acts as.
 * @param ledgers the ledger files read, each with the role its un-app'd workspace calls belong to
 * @param now epoch ms
 */
function readLedgers(ledgers: readonly LedgerSource[], now: number): Readings {
  const since = now - APP_ROLE_SILENT_MS;
  const calls = new Map<GithubRole, number>();
  const appInWindow = new Set<GithubRole>();
  const lastApp = new Map<GithubRole, string>();
  const newestMint = new Map<GithubRole, MintFailure>();
  for (const { role: home, lines } of ledgers) {
    for (const line of lines) noteLedgerLine({ line, home, since, calls, appInWindow, lastApp, newestMint });
  }
  return { calls, appInWindow, lastApp, newestMint };
}

function noteLedgerLine({ line, home, since, calls, appInWindow, lastApp, newestMint }: LedgerLineInput): void {
  const entry = parseLine(line);
  if (entry === null) return;
  const at = Date.parse(entry.time);
  if (Number.isNaN(at)) return;
  if (entry.resource === INCIDENT_RESOURCE) { noteMint(entry, newestMint); return; }
  const app = appOf(entry);
  if (app !== null && (lastApp.get(app) ?? "") < entry.time) lastApp.set(app, entry.time);
  if (at <= since) return;
  countCall({ role: roleOfCall(app, entry, home), app, calls, appInWindow });
}

function countCall({ role, app, calls, appInWindow }: CountCallInput): void {
  calls.set(role, (calls.get(role) ?? 0) + 1);
  if (app !== null) appInWindow.add(app);
}

/**
 * A failed mint's incident line, read into the newest mint per role: the newer line wins, because the newest is the only candidate that can qualify.
 * @param entry the incident line, parsed
 * @param newestMint the newest mint per role, updated in place
 */
function noteMint(entry: LedgerEntry, newestMint: Map<GithubRole, MintFailure>): void {
  const role = entry.command.startsWith(MINT_COMMAND) ? entry.command.slice(MINT_COMMAND.length) as GithubRole : null;
  if (role !== null && (newestMint.get(role)?.at ?? "") < entry.time) newestMint.set(role, mintOf(entry));
}

/**
 * The role an account names as an app, or `null` when the account is no app's.
 * @param entry the ledger line, parsed
 */
function appOf(entry: LedgerEntry): GithubRole | null {
  return entry.account.startsWith(APP_ACCOUNT) ? entry.account.slice(APP_ACCOUNT.length) as GithubRole : null;
}

/**
 * The role a call in the window acts as: the app when the account names one, else `scheduler` for a unit's or a script's call (no workspace) and the ledger's own role otherwise.
 * @param app the role the account names as an app, or `null`
 * @param entry the ledger line, parsed
 * @param home the ledger file's role, for a call with no workspace of its own
 */
function roleOfCall(app: GithubRole | null, entry: LedgerEntry, home: GithubRole): GithubRole {
  return app ?? (entry.workspace === NO_WORKSPACE ? "scheduler" : home);
}

/**
 * The silent role as the detector returns it: its calls in the window, the time of its newest app line, and its newest failed mint when the mint is at or after that line (any one when there is none).
 * @param role the declared role
 * @param readings the tick's readings of the ledger files
 */
function silentRoleOf(role: GithubRole, readings: Readings): SilentRole {
  const last = readings.lastApp.get(role) ?? null;
  const mint = readings.newestMint.get(role) ?? null;
  const isMintCounts = mint !== null && (last === null || mint.at >= last);
  return { role, calls: readings.calls.get(role) ?? 0, lastApp: last, mint: isMintCounts ? mint : null };
}

/**
 * THE REF NAMES THE EPISODE: the role and the time of its last app line (`never` when the text holds none). `recordFailures` skips a (key, ref) already logged for ever, so the ref must be
 * stable while the role stays silent -- the tick sees one episode on every run -- and differ for the next one, which begins after an app line has shown the role working. A window
 * start would be new every tick, and a calendar day would hide a second episode the same day.
 * @param silent the silent roles, as `appRoleSilent` returns them
 */
export const appRoleSilentEvents = (silent: readonly SilentRole[]): FailureEvent[] =>
  silent.map(({ role, lastApp }) => ({ classKey: APP_ROLE_SILENT, ref: `${role}@${lastApp === null ? "never" : lastApp}` }));
