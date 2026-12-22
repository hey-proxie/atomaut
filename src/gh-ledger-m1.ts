/**
 * Split out of `src/gh-ledger.ts` so every part stays within 500 lines (max-lines burndown, module 53 declarations).,Moved: ACCOUNTED_FLOOR, APP_LOGIN, DEFAULT_TOP, FIELDS, GRAPHQL_QUERY, HARNESS_SHELL, HOUR_MS, HourRow, LedgerEntry, NO_CALLER, NO_SESSION, PERCENT, POOL_POINTS, PRELOAD, PlacePr, QUEUED_EXIT, SCRIPT_NAME, SECONDARY_REFUSAL, SESSION_SHELL, SharePr, SpenderQuestion, UNNAMED_QUERY, attachFollowUps, cacheText, callerScript, cliOptions, countedTail, endsWithCounter, isAppLogin, ledgerAccountOf, metaOf, parseLedger, parseLine, parseRollup, placeMovement, points, poolOf, probeFor, readCost, readLedgers, renderByQuery, renderReport, rollupPathOf, settle, shareOne, spenderPhrase, spenderPhraseFor, topCallers, topQueries, topSpender, usedClause, withCall, withinHour. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { corePoolProbe } from "./ticket-port/core-pool-probe.ts";
import { graphqlPoolProbe } from "./ticket-port/graphql-pool-probe.ts";

/**
 * `sessionId` is the 9th field, the id of the session that made the call (`plugins/github/wrapper/gh`, #3589); a line from before it has 8 fields and NO `sessionId` key, so it reads to the same entry it always did.
 * `cache` is the 10th field, raw: `-` for a call the read cache did not look at, the verdict for a read it did (`verdictOf`), and NO key on a line from before it.
 * (agent-org#1395) `used` and `reset` are the 11th and 12th: the pool's own counter after the call (`X-Ratelimit-Used`, `X-Ratelimit-Reset` as an epoch), and NO key on a
 * line that did not read it. `settled` is set by `settle`, never by a parse: `read` says `cost` is what the pool's counter moved over this call and was read, `shared`
 * that `cost` is this call's share of a movement that covered several, which is an inference. `unplaced` is a movement no call in the ledger accounts for.
 * (agent-org#1420) `moved` is set by `settle` on the reading that closed a movement: the whole of what the counter moved since its window's last reading, placed or not,
 * which is what the hourly rollup keeps as the hour's counter.
 */
export type LedgerEntry = {time: string, account: string, resource: string, cost: number | null, status: number, command: string, query?: string, workspace: string, caller: string, sessionId?: string, cache?: string, used?: number, reset?: number, settled?: "read" | "shared", unplaced?: number, moved?: number};

const FIELDS = 8;

const NO_SESSION = "-";

export const DEFAULT_TOP = 15;

export const HOUR_MS = 3_600_000;

export const PERCENT = 100;

const SCRIPT_NAME = /([^/\s]+\.(?:mjs|cjs|js|ts|sh|py))\b/;

/** A unit's node is started with a preload (`--import file:///.../crash-exit.ts /.../work-gate.ts`, or `--import=./src/lib/crash-exit.ts src/work-tick.ts`): its argument is a module, never the unit, and was 2,756 of one ledger's 7,510 calls (#3590). */
const PRELOAD = /--import(?:=|\s+)\S+/g;

/** The shell Claude Code runs a Bash tool call in: `zsh -c source ~/.claude/shell-snapshots/snapshot-zsh-<ms>-<id>.sh ...`. */
const HARNESS_SHELL = /\/shell-snapshots\/snapshot-/;

/** What a session's shell is called: its snapshot file, `snapshot-zsh-<ms>-<id>.sh`, is one per session process and says nothing of what ran (#3590). */
export const SESSION_SHELL = "(a session's shell)";

/** (agent-org#1618) `plugins/github/wrapper/gh` widens the command of an `api graphql` call with the name of the read (`api graphql repository.issue.closedByPullRequestsReferences`); a line from before it says `api graphql` and no more. */
const GRAPHQL_QUERY = /^api graphql (\S+)$/;

/**
 * The report a person reads. Names the window it covers, because a ledger is bounded and a reading with no window is not one.
 * @param entries @param {{account?: string, resource?: string, limit?: number}} [where]
 */
export function renderReport(entries: LedgerEntry[], where: { account?: string; resource?: string; limit?: number; } = {}) {
  const rows = topCallers(settle(entries), where);
  if (entries.length === 0) return "gh ledger: no calls recorded\n";
  const span = `${entries[0].time} .. ${entries[entries.length - 1].time}`;
  const head = `gh ledger: ${entries.length} calls, ${span}${where.account ? `, account ${where.account}` : ""}\n`;
  const table = rows.map((r) =>
    `${String(r.points).padStart(7)} pts (${String(r.measured).padStart(6)} read)  ${String(r.calls).padStart(6)} calls  ` +
    `${String(r.failed).padStart(4)} failed  ${r.caller}  [${r.command}]`);
  return `${head}${table.join("\n")}\n`;
}

type SharePr = Readonly<{ out: LedgerEntry[]; index: number; before: Map<number, number>; pending: Map<number, number[]>; claimed: Set<number>; }>;

type PlacePr = Readonly<{ out: LedgerEntry[]; index: number; gap: number[]; moved: number; }>;

/** What a graphql call is called when its line names no read: written by a `plugins/github/wrapper/gh` from before the name was kept, or a call whose body was not in its arguments. Never given a guess. */
export const UNNAMED_QUERY = "(query not named)";

/** @param rows @param {{account?: string, since?: number, until?: number}} [where] */
export function renderByQuery(rows: ReturnType<typeof topQueries>, where: { account?: string; since?: number; until?: number; } = {}): string {
  const window = `${where.since === undefined || where.since === -Infinity ? "the start of the ledger" : new Date(where.since).toISOString()} .. ${where.until === undefined || where.until === Infinity ? "its end" : new Date(where.until).toISOString()}`;
  if (rows.length === 0) return `gh ledger by query: no graphql calls in ${window}${where.account ? `, account ${where.account}` : ""}\n`;
  const total = rows.reduce((sum, r) => sum + r.points, 0);
  const calls = rows.reduce((sum, r) => sum + r.calls, 0);
  const head = `gh ledger by query: ${calls} graphql calls, ${total} points in ${window}${where.account ? `, account ${where.account}` : ""}\n`;
  const table = rows.map((r) => `${String(r.points).padStart(7)} pts (${String(r.measured).padStart(6)} read)  ${String(r.calls).padStart(6)} calls  ${String(r.failed).padStart(4)} failed  ${r.query}`);
  return `${head}${table.join("\n")}\n`;
}

/**
 * (agent-org#1618) WHICH READ SPENT IT: the graphql calls grouped by the read they made (`LedgerEntry.query`), whoever the caller, ranked by points. `calls` and `points` are the
 * same figures `topCallers` gives (`settle`d, with the one-point floor for a call nobody read); a call whose line names no read is `UNNAMED_QUERY`, so a table that
 * does not add up to the pool says so in a row and not in a footnote. Only `api graphql` calls carry a name; `resource` defaults to graphql for that reason.
 * @param entries @param {{account?: string, resource?: string, limit?: number, since?: number, until?: number}} [where] `since`/`until` bound the window in epoch ms
 */
export function topQueries(entries: LedgerEntry[], { account, resource = "graphql", limit = DEFAULT_TOP, since = -Infinity, until = Infinity }: { account?: string; resource?: string; limit?: number; since?: number; until?: number; } = {}) {
  const byQuery: Map<string, { query: string; calls: number; points: number; measured: number; failed: number; }> = new Map();
  for (const entry of settle(entries)) {
    const at = Date.parse(entry.time);
    if (at < since || at > until) continue;
    if (account !== undefined && entry.account !== account) continue;
    if (entry.resource.replace(/\?$/, "") !== resource || !entry.command.startsWith("api graphql")) continue;
    const query = entry.query ?? UNNAMED_QUERY;
    byQuery.set(query, withCall(byQuery.get(query) ?? { query, calls: 0, points: 0, measured: 0, failed: 0 }, entry));
  }
  return [...byQuery.values()].sort((a, b) => b.points - a.points || b.calls - a.calls || a.query.localeCompare(b.query)).slice(0, limit);
}

/**
 * (#4148) THE HOURLY ROLLUP BESIDE THE LEDGER. The ledger keeps its newest half past 2 MiB (70 minutes of the busy afternoon this was written in), so `plugins/github/wrapper/gh` counts what
 * a trim is about to drop into `<ledger>.hourly` first: TAB lines of hour (`2026-10-08T13`), account, resource, calls, points READ, floor points and, 7th, the caller SCRIPT
 * (a11ign/a11ign#4148 residual: without it a per-caller reading existed only for the 80 minutes the raw ledger holds) and, 8th, what the pool's counter moved (agent-org#1420, `HourRow.moved`). A six-field line is one written before the caller was
 * kept: it is read as it always was and its calls have no caller to name. A reading for an hour is the two files added, and they never overlap, because a line is dropped from
 * the ledger in the same step that puts it in the rollup.
 */
export const rollupPathOf = (ledgerPath: string) => `${ledgerPath}.hourly`;

/**
 * `caller` is the script that made the calls; it is absent on a row written before the rollup kept one, whose calls have no caller to name.
 * (agent-org#1420) `moved` is the 8th field: what the pool's own counter moved over the readings in this row, placed on a call or not, so an hour trimmed out of the ledger
 * is read as the counter saw it and not as its floor. It is absent on a row written before it was kept, and on one no counter reading closed a movement in.
 */
export type HourRow = {hour: string, account: string, resource: string, calls: number, read: number, floor: number, caller?: string, moved?: number};

/** @param text @returns {HourRow[]} a line that is not six to eight fields with numbers is skipped, as a half ledger line is */
export function parseRollup(text: string): HourRow[] {
  const rows: HourRow[] = [];
  for (const line of text.split("\n")) {
    const fields = line.split("\t");
    const [calls, read, floor, moved] = [Number(fields[3]), Number(fields[4]), Number(fields[5]), fields.length === 8 ? Number(fields[7]) : 0];
    const isHourRow = fields.length >= 6 && fields.length <= 8 && /^\d{4}-\d\d-\d\dT\d\d$/.test(fields[0]) && [calls, read, floor, moved].every(Number.isFinite);
    if (isHourRow) {
      rows.push({ hour: fields[0], account: fields[1], resource: fields[2], calls, read, floor, ...(fields[6] ? { caller: fields[6] } : {}), ...(moved > 0 ? { moved } : {}) });
    }
  }
  return rows;
}

/** What the calls of an hour that no caller is recorded for are called: a rollup row from before the caller was kept, which is never given a guess. */
export const NO_CALLER = "(caller not recorded)";

const APP_LOGIN = /^(.+)\[bot\]$/;

/** @param login @returns {boolean} an App installation's login (`<slug>[bot]`), which no ledger line is written under */
export const isAppLogin = (login: string): boolean => APP_LOGIN.test(login);

/** `used` is the pool's own used points (`limit - remaining`, agent-org#1420), when the caller has them; the sentence states them beside the ledger's total. */
type SpenderQuestion = { ledgers: readonly string[]; login: string; appRoles?: readonly string[]; now?: number; read?: (path: string) => string; used?: number };

/** Under this share of the pool's used points the ledger is said to be short of the spender (agent-org#1420). */
const ACCOUNTED_FLOOR = 0.9;

/**
 * The sentence `api-pool-low` appends: who spent the account's last hour, from the ledger beside the config the call ran under. A ledger that is absent or unreadable is
 * `null`, not a guess: the caller leaves the detail as it was. ONE ledger and an ordinary account; `spenderPhraseFor` is the form that reads an App.
 * @param ledgerPath the account's ledger file
 * @param account the account whose last hour is read
 * @param [now] the clock the hour is read at
 * @param [read]
 */
export function spenderPhrase(ledgerPath: string, account: string, now: number = Date.now(), read: (path: string) => string = (path) => readFileSync(path, "utf8")) {
  return spenderPhraseFor({ ledgers: [ledgerPath], login: account, now, read });
}

/**
 * (#4916) The sentence `api-pool-low` appends for ONE pool's login, read from EVERY ledger the identity's calls may be written to (the workers', the leads' and the
 * reviewer's config directories each hold their own, and a role's calls land in the directory of whichever session made them). "No graphql point is recorded" is
 * said ONLY when every ledger named was read; one that could not be makes the reading UNREADABLE, since an unread directory may hold the spend. `null` is "no ledger
 * could be read at all", which the caller words.
 */
export function spenderPhraseFor({ ledgers, login, appRoles = [], now = Date.now(), read = (path) => readFileSync(path, "utf8"), used }: SpenderQuestion): string | null {
  const account = ledgerAccountOf(login, appRoles);
  if (account === null) return `${login} is an App no declared role owns (declared: ${appRoles.join(", ") || "none"}), so its spender is UNREADABLE`;
  const { entries, unread } = readLedgers(ledgers, read);
  if (unread.length === new Set(ledgers).size) return null; // an absent ledger is "could not read", which the caller words; there is nothing to guess at
  const as = account === login ? "" : `, read from ${account} ledger lines`;
  const top = topSpender(entries, { account, now });
  if (top === null) {
    return unread.length === 0 ? `no graphql point is recorded for ${login} in the last hour`
      : `no graphql point is recorded for ${login} in the ledgers that were read, and ${unread.join(", ")} could not be read, so the spender is UNREADABLE`;
  }
  const short = unread.length === 0 ? "" : ` (${unread.join(", ")} could not be read, so this is a floor)`;
  // A window the pool's counter was read in is not a floor: its total is the counter's movement, and the sentence says what of it was read, what shared, and what no call holds.
  const basis = top.counted === undefined ? `${top.total} floor points`
    : `${top.total} points by the pool's own counter: ${top.counted.read} read off it, ${top.counted.shared} shared between calls it was not read for, ${top.counted.floor} floor`
      + `${top.counted.unplaced > 0 ? `, and ${top.counted.unplaced} more that no ledgered call accounts for` : ""}`;
  return `${login}'s last hour (${basis}${as}${usedClause(top.total, used)}): top caller ${top.caller} [${top.command}], ${top.points} points (${Math.round(top.share * PERCENT)}%)${short}`;
}

/**
 * (#4148) WHO SPENT THE LAST HOUR: the caller with the most points in the window ending at `now`, as the line `api-pool-low` quotes. Names the SCRIPT, never the
 * pid; a window with no points says so rather than naming a caller of nothing.
 * @param entries @param {{account?: string, resource?: string, now?: number, windowMs?: number}} [where]
 * (agent-org#1395) `counted` is how `total` was arrived at when the pool's counter was read for any line in the window (`settle`): the points the counter said a call
 * spent (`read`), the points shared between calls it could not be read for (`shared`), the floor of the calls after the last reading (`floor`), and the movement no
 * call accounts for (`unplaced`). It is absent for a window with no counter reading, which is a floor and says so.
 * @returns
 */
export function topSpender(entries: LedgerEntry[], { account, resource = "graphql", now = Date.now(), windowMs = HOUR_MS }: { account?: string; resource?: string; now?: number; windowMs?: number; } = {}): { caller: string; command: string; points: number; share: number; total: number; counted?: { read: number; shared: number; floor: number; unplaced: number; }; } | null {
  const inWindow = settle(entries).filter((entry) => {
    const at = Date.parse(entry.time);
    return at > now - windowMs && at <= now;
  });
  const total = topCallers(inWindow, { account, resource, limit: Number.MAX_SAFE_INTEGER }).reduce((sum, r) => sum + r.points, 0);
  const [top] = topCallers(inWindow, { account, resource, limit: 1 });
  if (top === undefined || top.points === 0) return null;
  const spent = inWindow.filter((e) => (account === undefined || e.account === account) && e.resource.replace(/\?$/, "") === resource);
  // a window with any line that carries the pool's counter is a counted one, even when no line in it needed settling: what the counter moved past the calls is `unplaced`
  const counted = spent.some((e) => e.settled !== undefined || e.used !== undefined)
    ? spent.reduce((sum, entry) => {
      const countsAsRead = entry.settled === "read" || (entry.settled === undefined && entry.cost !== null);
      return {
        read: sum.read + (countsAsRead ? points(entry) : 0),
        shared: sum.shared + (entry.settled === "shared" ? points(entry) : 0),
        floor: sum.floor + (entry.settled === undefined && entry.cost === null ? points(entry) : 0),
        unplaced: sum.unplaced + (entry.unplaced ?? 0),
      };
    }, { read: 0, shared: 0, floor: 0, unplaced: 0 })
    : undefined;
  return { caller: top.caller, command: top.command, points: top.points, share: top.points / total, total, ...(counted === undefined ? {} : { counted }) };
}

/**
 * The callers ranked by points, within one account (and one resource, if named).
 * `measured` counts the points a response REPORTED, and `points` adds the one-point floor for every call that did not, so a
 * caller whose number is mostly floor can be told from one whose number was read.
 * @param entries the list of LedgerEntry
 * @param [where]
 * @param where.account the string
 * @param where.resource the string
 * @param where.limit the number
 */
export function topCallers(entries: LedgerEntry[], { account, resource, limit = DEFAULT_TOP }: { account?: string; resource?: string; limit?: number; } = {}) {
  const byKey: Map<string, { caller: string; command: string; calls: number; points: number; measured: number; failed: number; }> = new Map();
  for (const entry of entries) {
    if (account !== undefined && entry.account !== account) continue;
    if (resource !== undefined && entry.resource.replace(/\?$/, "") !== resource) continue;
    const caller = callerScript(entry.caller);
    const key = `${caller}\t${entry.command}`;
    byKey.set(key, withCall(byKey.get(key) ?? { caller, command: entry.command, calls: 0, points: 0, measured: 0, failed: 0 }, entry));
  }
  return [...byKey.values()].sort((a, b) => b.points - a.points || b.calls - a.calls).slice(0, limit);
}

/**
 * The script a call came from, read off the calling process's command line (`node /x/src/work-gate.ts --json` ->
 * `work-gate.ts`), past any `--import` preload; a session's shell is `SESSION_SHELL`, and any other caller that is no script
 * (`herdr`) is named by its first word.
 */
export function callerScript(caller: string) {
  if (HARNESS_SHELL.test(caller)) return SESSION_SHELL;
  const unit = caller.replace(PRELOAD, "");
  return unit.match(SCRIPT_NAME)?.[1] ?? (unit.trim().split(/\s+/)[0] || "unknown");
}

/** A row of `topCallers` or `topQueries` with one more ledger call counted into it. PURE. */
function withCall<Row extends { calls: number; points: number; measured: number; failed: number; }>(row: Row, e: LedgerEntry): Row {
  return { ...row, calls: row.calls + 1, points: row.points + points(e), measured: row.measured + readCost(e), failed: row.failed + (e.status === 0 ? 0 : 1) };
}

/** @returns the points a RESPONSE or the pool's counter said this call spent; a share of a movement that covered several calls is not read */
export const readCost = (e: LedgerEntry) => (e.settled === "shared" ? 0 : e.cost ?? 0);

/**
 * A call's points: the cost the response carried, else ONE for a call known (`graphql`) or inferred (`graphql?`) to spend
 * the GRAPHQL pool, else none. An empty cost is "at least one point", never zero, so the floor under-reads and never over-reads.
 */
export function points(entry: LedgerEntry) {
  if (entry.cost !== null) return entry.cost;
  return entry.resource.startsWith("graphql") ? 1 : 0;
}

/**
 * (agent-org#1395) THE POOL'S OWN COUNTER, PUT BACK ON THE CALLS THAT MOVED IT. Measured 2026-10-13: a pool that went from full to 5 of 5000 in an hour had 1,557
 * ledger lines, none with a `cost`, so each read as the one-point floor and the ledger explained 30% of it. `plugins/github/wrapper/gh` now writes the pool's counter beside every
 * `api graphql` call, and the counter's movement between two readings IS the points spent between them, by whoever, so this gives each reading the movement since
 * the one before it (`settled: "read"`), and shares a movement that covered readings it could not make (a `pr list`, whose response head the wrapper does not
 * ask for) across those calls and the reading that closed it (`settled: "shared"`, an inference and said as one). Per account, in time order; a counter that
 * went BACK within one reset window is two calls answered out of order, and moves nothing.
 *
 * THE FIRST READING OF A RESET WINDOW IS A BASELINE, never a movement: a ledger is trimmed, so the first line it holds may be the window's four-hundredth call, and
 * giving it the whole counter would charge a handful of calls with an hour. A line whose response carried its own `cost` keeps it and is taken out of the movement.
 * What a movement holds beyond that and has no call to go to is `unplaced`, on the reading that closed it: spend by a holder of the token that is not in the
 * ledger, which is the one thing a counter shows and a ledger line cannot.
 * @param entries @returns {LedgerEntry[]} the same lines in the same order; the argument is not changed
 */
export function settle(entries: LedgerEntry[]): LedgerEntry[] {
  const out = entries.map((e) => ({ ...e }));
  const byAccount: Map<string, number[]> = new Map();
  out.forEach((entry, index) => {
    if (entry.settled !== undefined || !entry.resource.startsWith("graphql")) return;
    byAccount.set(entry.account, [...(byAccount.get(entry.account) ?? []), index]);
  });
  for (const indices of byAccount.values()) {
    indices.sort((a, b) => Date.parse(out[a].time) - Date.parse(out[b].time) || a - b);
    // One baseline PER RESET WINDOW, not per account: a token's window resets on its own clock, and one account (`app:scheduler`) runs several
    // at once (2026-10-15 16Z: four reset epochs in one hour, 123 switches among 776 readings). A single baseline restarted on every switch,
    // so most readings were baselines and read as floor (#1482).
    const before: Map<number, number> = new Map();
    // A counter-less line is waiting for a share in EVERY window that has its baseline by the time it appears: its window is not known, so the first
    // reading that brackets it claims it, and no other window's reading takes it again. A window's baseline clears only that window's list; clearing one
    // gap for all windows lost a line between two readings of one window whenever another window's baseline came between them (agent-org#1500 review).
    const pending: Map<number, number[]> = new Map();
    const claimed = new Set<number>();
    for (const index of indices) shareOne({ out, index, before, pending, claimed });
  }
  return out;
}

function shareOne({ out, index, before, pending, claimed }: SharePr): void {
  const entry = out[index];
  if (entry.used === undefined || entry.reset === undefined) { for (const list of pending.values()) list.push(index); return; }
  const last = before.get(entry.reset);
  before.set(entry.reset, Math.max(last ?? 0, entry.used));
  const gap = (pending.get(entry.reset) ?? []).filter((j) => !claimed.has(j));
  pending.set(entry.reset, []);
  if (last === undefined) return; // the baseline: this line and what led up to it stay at their floor
  gap.forEach((j) => claimed.add(j));
  entry.moved = Math.max(0, entry.used - last);
  placeMovement({ out, index, gap, moved: entry.moved });
}

function placeMovement({ out, index, gap, moved }: PlacePr): void {
  const readings = out; const entry = readings[index];
  const unknown = [...gap, index].filter((j) => readings[j].cost === null);
  const left = Math.max(0, moved - [...gap, index].reduce((sum, j) => sum + (readings[j].cost ?? 0), 0));
  if (unknown.length === 0) { if (left > 0) entry.unplaced = left; return; }
  // the closing reading takes the remainder first: it is the one call whose own movement is in the figure
  const share = Math.floor(left / unknown.length);
  const extra = left - share * unknown.length;
  const order = [index, ...gap].filter((j) => readings[j].cost === null);
  order.forEach((entryIndex, rank) => { readings[entryIndex].cost = share + (rank < extra ? 1 : 0); readings[entryIndex].settled = unknown.length === 1 ? "read" : "shared"; });
}

/**
 * (#4916) THE NAME A POOL'S LOGIN IS LEDGERED UNDER. An account's calls are written under its own login, but `plugins/github/wrapper/gh` writes an App's under `app:<role>`
 * (the role's token, not a name GitHub gave it), so the login a pool's headers report (`a11ign-scheduler[bot]`) never equals a ledger account and every
 * App pool read as spent by nobody. `appRoles` is the roles `host.json` declares as `github-apps`. THE DECLARATION HOLDS NO SLUG (only `appId`, `keyPath`
 * and `installationId`), so the slug is matched to the role it names: the slug IS the role, or ends `-<role>` (`a11ign-scheduler` for `scheduler`).
 * @param login @param {readonly string[]} appRoles
 * @returns the ledger account; `null` for an App no declared role owns, which is an unknown and never "nobody spent it"
 */
export function ledgerAccountOf(login: string, appRoles: readonly string[]): string | null {
  const slug = APP_LOGIN.exec(login)?.[1];
  if (slug === undefined) return login;
  const owner = appRoles.find((role) => slug === role || slug.endsWith(`-${role}`));
  return owner === undefined ? null : `app:${owner}`;
}

/** @param paths @param {(path: string) => string} read @returns {{entries: LedgerEntry[], unread: string[]}} each distinct path once, so a ledger named twice is not counted twice */
function readLedgers(paths: readonly string[], read: (path: string) => string): { entries: LedgerEntry[]; unread: string[]; } {
  const entries: LedgerEntry[] = [];
  const unread: string[] = [];
  for (const path of new Set(paths)) {
    try {
      entries.push(...parseLedger(read(path)));
    } catch {
      unread.push(path); // named in the sentence, so the reader knows which directory the reading is short of
    }
  }
  return { entries, unread };
}

/** @param text @returns {LedgerEntry[]} */
export function parseLedger(text: string): LedgerEntry[] {
  return text.split("\n").map(parseLine).filter((e) => e !== null);
}

/**
 * One ledger line, or null for a line that is not one (a half line left by a trim or a crash is skipped, never guessed at).
 * @param line @returns {LedgerEntry | null}
 */
export function parseLine(line: string): LedgerEntry | null {
  const fields = line.split("\t");
  if (fields.length < FIELDS || !/^\d{4}-\d\d-\d\dT/.test(fields[0])) return null;
  const status = Number(fields[4]);
  if (!Number.isInteger(status)) return null;
  const sessionId = fields.length > FIELDS ? fields[FIELDS] : NO_SESSION;
  const shaped = endsWithCounter(fields);
  const cache = cacheText({ fields, shaped });
  const query = GRAPHQL_QUERY.exec(fields[5])?.[1];
  const counter = countedTail({ fields, shaped });
  return { time: fields[0], account: fields[1], resource: fields[2], cost: fields[3] === "" ? null : Number(fields[3]), status,
    command: fields[5], ...(query === undefined ? {} : { query }), workspace: fields[6], caller: fields[FIELDS - 1], ...(sessionId === NO_SESSION || sessionId === "" ? {} : { sessionId }),
    ...(cache === undefined ? {} : { cache }),
    ...(counter === null ? {} : counter) };
}

/**
 * Whether a ledger line ends with the pool's counter: (agent-org#1395) a line of twelve or more fields ends in the pool's counter, so its last two fields are the counter's -- `-` is a call
 * that could not say, and still marks the two fields as the counter's. PURE.
 * @param fields the line's tab-separated fields
 */
function endsWithCounter(fields: string[]): boolean {
  const counter = /^(\d+|-)$/;
  return fields.length >= FIELDS + 4 && counter.test(fields[fields.length - 2]) && counter.test(fields[fields.length - 1]);
}

/**
 * A line's cache text: everything after the 9th field is the 10th, so a tab inside it leaves a field `verdictOf` refuses rather than shifting the ones before it; the counter's two fields are
 * taken off the end first when the line ends with them. `undefined` for a line with no tenth field. PURE.
 * @param cache what is cached
 * @param cache.fields the line's tab-separated fields
 * @param cache.shaped whether the line ends with the pool's counter
 */
function cacheText({ fields, shaped }: { fields: string[]; shaped: boolean; }): string | undefined {
  return fields.length > FIELDS + 1 ? fields.slice(FIELDS + 1, shaped ? -2 : undefined).join("\t") : undefined;
}

/**
 * The pool's counter a ledger line ends with: its last two fields when both are digits, else `null`. PURE.
 * @param counter what is counted
 * @param counter.fields the line's tab-separated fields
 * @param counter.shaped whether the line ends with the counter's two fields
 */
function countedTail({ fields, shaped }: { fields: string[]; shaped: boolean; }): { used: number; reset: number } | null {
  if (!shaped) return null;
  if (!/^\d+$/.test(fields[fields.length - 2]) || !/^\d+$/.test(fields[fields.length - 1])) return null;
  return { used: Number(fields[fields.length - 2]), reset: Number(fields[fields.length - 1]) };
}

/**
 * (agent-org#1420) THE LEDGER'S TOTAL BESIDE THE POOL'S OWN COUNT: `used` is what the pool says it spent, `total` what the ledger accounts for, and the share is stated rather
 * than left to a reader to compute. Under 90% the sentence says the rest was spent by calls this ledger does not hold. The last hour of the ledger is not the pool's
 * window, so a share over 100% is possible and is printed as it is. Nothing is said for a pool with no used points: `used` of 0 is no divisor.
 * @param total @param {number | undefined} used @returns {string} empty, or `; the pool's own used points are N and the ledger accounts for P% of them ...`
 */
function usedClause(total: number, used: number | undefined): string {
  if (used === undefined || !(used > 0)) return "";
  const share = total / used;
  return `; the pool's own used points are ${used} and the ledger accounts for ${Math.round(share * PERCENT)}% of them`
    + `${share < ACCOUNTED_FLOOR ? `, under ${Math.round(ACCOUNTED_FLOOR * PERCENT)}%, so ${used - total} points were spent by calls this ledger does not hold` : ""}`;
}

/** The exit status `plugins/github/wrapper/gh` returns for a call it has queued: "held, not sent", which is neither success nor failure (EX_TEMPFAIL). */
export const QUEUED_EXIT = 75;

/** A user's primary pool, GraphQL and REST each, per hour. A GitHub App's is larger (a floor of 5,000 that scales with the installation), so for an `app:<role>` this under-states the limit and the alarm fires EARLY, never late. */
export const POOL_POINTS = 5000;

/** `plugins/github/wrapper/gh` greps the same two phrases lists (`rate_limit_kind`); `gh-ledger.test.ts` feeds both the same fixtures so they cannot drift apart unseen. */
export const SECONDARY_REFUSAL = /secondary rate limit|abuse detection|submitted too quickly/i;

/**
 * Attach follow-up calls to a queued one: they run after it succeeds, in order, and never when it did not (`pr:open`'s arm and label
 * of a PR that does not exist yet). A follow-up that fails is reported and does not stop the ones after it.
 * @param entry @param {string[][]} steps
 * @param entry.dir the string
 * @param entry.id the string
 */
export function attachFollowUps({ dir, id }: { dir: string; id: string; }, steps: string[][]) {
  steps.forEach((step, n) => writeFileSync(join(dir, `${id}.then.${n + 1}`), step.map((a) => `${a}\0`).join("")));
}

/** @returns the pool a ledger line spent: `graphql?` is a graphql call inferred from its command family; a cache hit, an incident and a queue event spend none */
export function poolOf(entry: LedgerEntry): "graphql" | "core" | null {
  const resource = entry.resource.replace(/\?$/, "");
  return resource === "graphql" || resource === "core" ? resource : null;
}

/** Whether `at` falls inside the hour ending `nowMs`. PURE. */
export function withinHour(at: number, nowMs: number): boolean {
  return at > nowMs - HOUR_MS && at <= nowMs;
}

/**
 * The probe for the pool a refusal names, or `null` when it cannot be had: both pools' probes are the code host's (`corePoolProbe`, `graphqlPoolProbe`), and a code host that cannot be loaded is no answer, which the queue
 * retry reads as it reads a pool that gave none, and never as a reason to stop retrying what GitHub refused.
 */
export function probeFor(stderr: string): string[] | null {
  try {
    return [...(/graphql/i.test(stderr) ? graphqlPoolProbe() : corePoolProbe())];
  } catch {
    return null;
  }
}

/** @param text @returns {Record<string, string>} the `key<TAB>value` lines of a `.meta` file */
export function metaOf(text: string): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const line of text.split("\n")) {
    const tab = line.indexOf("\t");
    if (tab > 0) fields[line.slice(0, tab)] = line.slice(tab + 1);
  }
  return fields;
}

export function cliOptions(argv: string[]) {
  const out: { file?: string; account?: string; resource?: string; limit?: number; perHour?: boolean; byRead?: boolean; byQuery?: boolean; since?: number; until?: number; } = {};
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === "--account") out.account = argv[++index];
    else if (argv[index] === "--resource") out.resource = argv[++index];
    else if (argv[index] === "--top") out.limit = Number(argv[++index]);
    else if (argv[index] === "--per-hour") out.perHour = true;
    else if (argv[index] === "--by-read") out.byRead = true;
    else if (argv[index] === "--by-query") out.byQuery = true;
    else if (argv[index] === "--since") out.since = Date.parse(argv[++index]);
    else if (argv[index] === "--until") out.until = Date.parse(argv[++index]);
    else out.file = argv[index];
  }
  return out;
}
