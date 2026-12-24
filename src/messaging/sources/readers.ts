/** This file imports only node's own modules and two files beside it, on purpose: `hand-fix-ledger.ts` imports it, and must load nothing else. */
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { readCompletion } from "../../lib/tick-completion.ts";
import { readLedgerLines } from "../ledger/ledger.ts";
import { ifTheProjectHasIt, ifTheRepositoryHasIt } from "./absent.ts";
import { stillReading } from "./stall.ts";

const MERGED_PULLS_WINDOW = 30;
const TRUNK_RUNS_WINDOW = 20;
const CI_RUNS_WINDOW = 20;
/** Failed runs whose annotations one run of the watcher will read: each costs a jobs call and one per failed job, so a backlog drains over runs. */
const ANNOTATION_READS_PER_RUN = 6;
const MS_PER_SECOND = 1000;
const MS_PER_MINUTE = 60_000;
/** Rows carrying one of these are not waiting for a session: held, blocked, or waiting on somebody's answer. */
const NOT_WAITING = /^(blocked|hold(:.*)?|answer:.*)$/;
/** `fleet-watch` stamps every answering worker with the poll's own clock and writes the file just after, so a worker that answered the last poll is within this of the write. */
const POLL_SLACK_MS = 2 * MS_PER_MINUTE;
/** `fleet-watch` runs hourly (`OnCalendar=*:47`): two missed firings and a margin is what a stopped watcher looks like (`watch.ts`'s `FLEET_STATE_MAX_AGE_MS`, the same figure). */
export const FLEET_READING_MAX_AGE_MS = 130 * MS_PER_MINUTE;
/** The events a fix row can be named for: the keys `incidents.ts` emits, and the only ones whose message carries a `Doing` line. */
const FIX_ROW_KEY = /^incident:[a-z][a-z-]*$/;
/** The delivery ledger in the state directory (`defaultLedgerPath`'s own file name, in the directory `watch.ts` passes as `stateDir`). */
const LEDGER_FILE = "ledger.jsonl";
const ANNOTATIONS_FILE = "ci-annotations.json";
export const SYSTEMD_PROPERTIES = "ActiveState,StateChangeTimestamp,InactiveEnterTimestamp";

/** A GET of one REST path, as `gh api <path>` parses it. */
export type Github = { api: (path: string) => Promise<any> };
export type Repo = { github: Github; repo: string };

const isCount = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0;
const isStringOrNull = (value: unknown): boolean => value === null || typeof value === "string";
const isStringList = (value: unknown): boolean => Array.isArray(value) && value.every((item) => typeof item === "string");

/**
 * A record the hourly check wrote, with EVERY field the reading depends on present and of its type: the time it was taken, the start of the run (a string or null),
 * why the manifest could not be read (a string or null), how many boxes answered of how many, the differences and the boxes whose state was lost. `{}` (a check that
 * never ran) is not one, and neither is a record with a field missing or mistyped: a default there (a count of 0, a list of none) would read as a clean fleet.
 * @param record the mirrored record, as read from the file
 */
const isDriftRecord = (record: any): boolean => hasDriftStructure(record) && hasDriftFacts(record);

/**
 * The record's time and the lists it carries.
 * @param record the mirrored record, as read from the file
 */
const hasDriftStructure = (record: any): boolean => typeof record?.checkedAt === "string" && Array.isArray(record.differences) && isStringList(record.carryLost);

/**
 * The record's run start, why the manifest could not be read, and how many boxes answered of how many.
 * @param record the mirrored record, as read from the file
 */
const hasDriftFacts = (record: any): boolean => isStringOrNull(record.firstSeenAt) && isStringOrNull(record.unreadable) && isCount(record.reachable) && isCount(record.total);

/**
 * What a difference says besides its box: the field, what it has (or null) and what the manifest wants, and whether the box did not answer this hour.
 * @param entry one difference, as the record lists it
 */
const hasDifferenceFacts = (entry: Record<string, unknown>): boolean =>
  typeof entry.field === "string" && typeof entry.wants === "string" && isStringOrNull(entry.has) && typeof entry.carried === "boolean";

/**
 * `worker-2` before `worker-10`: the order a person reads a list of numbered machines in.
 * @param a the first name to compare
 * @param b the second name to compare
 */
const byNumberedName = (a: string, b: string): number => a.localeCompare(b, "en", { numeric: true });

/**
 * Who `fleet-watch` last saw answer and who it did not, by NAME. **`fleet-watch-state.json` alone cannot say who is up**: it holds only the workers that
 * answered and were not ready (`advance` drops `ready`, `busy` and `unreachable`), so it is `{}` on a healthy fleet. The roster is
 * `fleet-captures-state.json`, which every answering worker is stamped into with the poll's clock (`seenAt`); a worker that did not answer keeps its
 * OLD stamp, so it is the one not within `POLL_SLACK_MS` of the file's write. Up is what answered and is not in the non-ready state; down is the rest of
 * the roster, an unreachable box included (it is down to the chairman whether or not fleet-watch calls that its resting state).
 *
 * **Both files must be fresh and the roster must be non-empty, else it THROWS**: "no worker is down" over a watcher that stopped, or over a roster nobody
 * is on, is the false all-clear this layer exists to refuse. A worker that has never answered since the roster began is not on it, and is not known.
 * Returns: `polledAt` is the OLDER of the two files' write times
 * @param options where the two files are, the clock, and how old a reading may be
 * @param options.statePath the state file `fleet-watch` writes
 * @param options.capturesPath the roster file that stamps every answering worker
 * @param options.now the clock, in epoch milliseconds
 * @param options.maxAgeMs how old the watcher's last write may be before it is refused
 */
export function readFleetRoster({ statePath, capturesPath, now, maxAgeMs = FLEET_READING_MAX_AGE_MS }: { statePath: string; capturesPath: string; now: number; maxAgeMs?: number; }): { up: string[]; down: string[]; polledAt: number; } {
  const notReady = Object.keys(readFleetState({ path: statePath }).state);
  const captures = readCaptures(capturesPath);
  const wroteAt = statSync(capturesPath).mtimeMs;
  const polledAt = Math.min(wroteAt, statSync(statePath).mtimeMs);
  if (now - polledAt > maxAgeMs) throw new RangeError(`fleet-watch last wrote its state ${Math.round((now - polledAt) / MS_PER_MINUTE)} minutes ago: that is not a reading of the fleet`);
  const roster = rosterOf(captures, { wroteAt, capturesPath });
  const up = roster.filter(({ name, answered }) => answered && !notReady.includes(name)).map(({ name }) => name).sort(byNumberedName);
  const down = [...new Set([...roster.filter(({ name }) => !up.includes(name)).map(({ name }) => name), ...notReady])].sort(byNumberedName);
  return { up, down, polledAt };
}

function readCaptures(capturesPath: string): { workers: Record<string, unknown> } {
  const captures = JSON.parse(readFileSync(capturesPath, "utf8"));
  const isMalformedCaptures = captures === null || typeof captures !== "object" || captures.workers === null || typeof captures.workers !== "object" || Array.isArray(captures.workers);
  if (isMalformedCaptures) {
    throw new TypeError(`${capturesPath}: an object with a \`workers\` object was expected`);
  }
  return captures;
}

function rosterOf(captures: { workers: Record<string, unknown> }, { wroteAt, capturesPath }: { wroteAt: number; capturesPath: string }): { name: string; answered: boolean }[] {
  const roster = Object.entries(captures.workers).map(([key, entry]) => {
    const seenAt = (entry as { seenAt: number } | null)?.seenAt as number;
    if (!Number.isFinite(seenAt)) throw new TypeError(`${capturesPath}: ${workerName(key)} has no numeric seenAt`);
    return { name: workerName(key), answered: wroteAt - seenAt <= POLL_SLACK_MS };
  });
  if (roster.length === 0) throw new RangeError(`${capturesPath} names no worker: nothing is known to be up or down`);
  return roster;
}

/**
 * Returns the worker's name: an address has no business in a message to a chat provider.
 * @param key `<name>  <host>:<port>` or a bare name
 */
function workerName(key: string): string {
  return key.trim().split(/\s+/)[0];
}

/**
 * `fleet-watch`'s state: worker -> since when it has not been ready, and the time the file was written (its modification time), which is what
 * lets the source refuse a watcher that stopped. A MISSING file throws: `fleet-watch`'s own reader calls that "empty", which is right for it and
 * would be a false all-clear here. **Only the worker's NAME is kept.** The key is `<name>  <host>:<port>`, and a LAN address has no business in a
 * message to a chat provider or in a ledger.
 * @param options where the state file is
 * @param options.path the state file `fleet-watch` writes
 */
export function readFleetState({ path }: { path: string; }): { state: Record<string, number>; writtenAt: number; } {
  const stored = JSON.parse(readFileSync(path, "utf8"));
  if (stored === null || typeof stored !== "object" || Array.isArray(stored)) throw new TypeError(`${path}: an object of worker to time was expected`);
  const state: Record<string, number> = {};
  for (const [key, since] of Object.entries(stored)) {
    const name = key.trim().split(/\s+/)[0];
    state[name] = Math.min(state[name] ?? Infinity, Number(since));
  }
  return { state, writtenAt: statSync(path).mtimeMs };
}

/**
 * When the gate last COMPLETED a tick (the tick's own record, not the unit's timestamp: a tick that died at import moves that as surely as a good one). Absent or
 * unreadable THROWS, as `readCompletion` does.
 * @param options where the record is
 * @param options.recordPath the completion record `work-tick.ts` writes
 */
export function readLastTick({ recordPath }: { recordPath: string; }): { at: number; } {
  return { at: readCompletion(recordPath).at };
}

/**
 * The rows waiting for a session to take them: `ready` and open, no hold on them, and not a pull request (the issues listing returns both). It approximates
 * the gate's own order list, which this file may not call, so a row held by a `Not-before` date still counts.
 * @param options the GitHub reads and the repository
 * @param options.github the GitHub reads
 * @param options.repo the repository the rows are in
 */
export async function readWaitingRows({ github, repo }: Repo): Promise<{ number: number; }[]> {
  const issues = asArray(await github.api(`repos/${repo}/issues?labels=ready&state=open&per_page=100`), "issues");
  const held = (issue: { labels?: unknown }) => asArray(issue.labels, "labels").some((label) => NOT_WAITING.test(String(label?.name ?? label)));
  return issues.filter((issue) => issue.pull_request === undefined && !held(issue)).map((issue) => ({ number: issue.number }));
}

function asArray(value: unknown, field: string): any[] {
  if (!Array.isArray(value)) throw new TypeError(`${field}: an array was expected, got ${JSON.stringify(value)?.slice(0, 80)}`);
  return value;
}

export const ORG_ACCOUNT_LOGINS = Object.freeze(["a11ign-ai-workers", "a11ign-ai-leads", "a11ign-bot"]);
export const ORG_APP_SLUGS = Object.freeze(["a11ign-scheduler", "a11ign-workers", "a11ign-managers"]);
/**
 * THE ORG'S OWN GITHUB LOGINS, whose comments on a fix row say what is being done and whose commits and pull requests are not a hand fix. **The one list**:
 * `hand-fix-ledger.ts` imports it from here (this file is the leaf and that one imports the tool, so it cannot go the other way), so a login added here is
 * read by both and a second copy cannot drift from it.
 *
 * Two kinds. The ACCOUNTS are people-shaped logins the org's sessions act as. The APPS are the GitHub Apps the org runs, and an App is spelled three ways by three readers of the same author: `<slug>[bot]` in
 * REST (a comment's `user.login`, a commit's author), `<slug>` for a GraphQL `Bot` node and `app/<slug>` in `gh pr list --json author`. Left out, an App's
 * write reads as a person: a hand fix in the ledger, and "not the org's word" on a fix row.
 */
export const ORG_LOGINS = Object.freeze([...ORG_ACCOUNT_LOGINS, ...ORG_APP_SLUGS.flatMap((slug) => [`${slug}[bot]`, slug, `app/${slug}`])]);
const INCIDENT_LABEL = "incident";
const COMMENTS_PER_PAGE = 100;

/**
 * Returns the `Incident: <key>` line a fix row's body carries, on a line of its own.
 * @param key the incident key, such as `incident:trunk-red`
 */
const incidentLine = (key: string): RegExp => new RegExp(`^Incident:[ \\t]*${key}[ \\t]*$`, "m");

/**
 * The readers, bound to one repository, one state directory and one set of outside reads. Everything that reaches outside the process comes in as a dependency, so a test
 * replaces it, and the files this layer keeps live under `stateDir`. Each reader throws on failure, and the source turns that throw into `cannot-ask`, never into an all-clear.
 * The failure ledger is read only when `failureLedgerPath` is given, so a caller that names none is never read for it.
 * @param options what the readers are bound to
 * @param options.github the GitHub reads
 * @param options.repo the repository the reads are for
 * @param options.stateDir the directory the files this layer keeps live in
 * @param options.fleetStatePath the state file `fleet-watch` writes
 * @param options.unit the work-tick unit's name, or undefined when the project declares none
 * @param options.systemctl the systemctl call that reads the unit
 * @param options.completionPath where `work-tick.ts` records a completed tick
 * @param options.ledgerPath the delivery ledger, which defaults to its file in `stateDir`
 * @param options.failureLedgerPath the gate's failure ledger, when there is one
 * @param options.fleetDriftPath the mirrored drift record
 */
export function createReaders({ github, repo, stateDir, fleetStatePath, unit, systemctl, completionPath, ledgerPath = join(stateDir, LEDGER_FILE), failureLedgerPath, fleetDriftPath }: {
  github: Github; repo: string; stateDir: string; fleetStatePath: string; fleetDriftPath: string; unit: string | undefined; systemctl: (argv: string[]) => Promise<string>; completionPath: string; ledgerPath?: string; failureLedgerPath?: string;
}) {
  return {
    readLastMerge: () => readLastMerge({ github, repo }), readTrunkRuns: () => readTrunkRuns({ github, repo }),
    readCiRuns: () => readCiRuns({ github, repo, stateDir }), readGateUnit: () => readGateUnit({ unit, systemctl, recordPath: completionPath }),
    readFleetState: () => ifTheProjectHasIt(fleetStatePath, () => readFleetState({ path: fleetStatePath })),
    readFleetDrift: () => ifTheProjectHasIt(fleetDriftPath, () => readFleetDrift({ path: fleetDriftPath })),
    readFixRow: (key: string) => readFixRow({ github, repo, key }), readEpisodeStart: (key: string) => readEpisodeStart({ ledgerPath, key }),
    ...(failureLedgerPath === undefined ? {} : { readFailureLedger: () => readFailureLedgerText(failureLedgerPath) }),
  };
}

/**
 * The failure ledger's text, or `null` when the file does not exist (nothing has been recorded). Any other failure to read it throws: that is not "nothing recorded".
 * @param path the failure ledger's file
 */
function readFailureLedgerText(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    if ((error as { code?: string })?.code === "ENOENT") return null;
    throw error;
  }
}

/**
 * When the chairman was TOLD of the episode of `key` that is open now: the ledger's first delivered line since the last clear. The ledger is the only memory
 * of an episode (the sources keep none), and what it holds is the send, not the start, so this is a floor on how long the thing stood. `null` when the ledger
 * holds no open episode for the key; an unreadable ledger throws.
 * @param options the ledger and the incident key
 * @param options.ledgerPath the delivery ledger
 * @param options.key the incident key
 */
export function readEpisodeStart({ ledgerPath, key }: { ledgerPath: string; key: string; }): number | null {
  let told: number | null = null;
  const clearsTold = (line: Record<string, any>): boolean => line.status === "withdrawn" || (line.status === "sent" && line.kind === "cleared");
  for (const line of readLedgerLines(ledgerPath)) {
    if (line.direction === "in" || line.key !== key) continue;
    if (clearsTold(line)) told = null;
    else if (["sent", "digested"].includes(line.status) && ["first", "update", "reminder"].includes(line.kind)) told ??= Date.parse(line.ts);
  }
  return told;
}

/**
 * The open row that holds the fix for one incident, and what the org last said on it: **a row labelled `incident` whose body carries an
 * `Incident: <key>` line** (`Incident: incident:trunk-red`). The listing filters on the label and returns bodies, so
 * the key is matched here and no search call is made. What is being done is the newest comment from an ORG account (`ORG_LOGINS`) on that row: a comment from
 * anyone else is not the org's word.
 *
 * **An open pull request carrying the same label and line counts.** The trunk-red order tells the fixer to open a PULL REQUEST, and the issues listing
 * returns both kinds, so skipping pull requests made the fix invisible exactly while it was open. `holder` is the `session:` label's name when one is on it.
 *
 * Returns `null` ONLY when GitHub answered and no open item names the key; a failed call, or a key that is not an incident key, THROWS, because "could
 * not ask" and "nobody has picked it up" are different readings and the message tells the chairman which. Several: the oldest, the one first opened for it. An item
 * with no org comment is `{ number }`.
 * @param options the GitHub reads, the repository and the incident key
 * @param options.github the GitHub reads
 * @param options.repo the repository the row is in
 * @param options.key the incident key
 */
export async function readFixRow({ github, repo, key }: Repo & { key: string; }): Promise<(import("./stall.ts").FixRow & { holder?: string; }) | null> {
  if (!FIX_ROW_KEY.test(key)) throw new TypeError(`readFixRow: ${JSON.stringify(key)} is not an incident key`);
  const issues = asArray(await github.api(`repos/${repo}/issues?labels=${INCIDENT_LABEL}&state=open&per_page=100`), "issues");
  const named = incidentLine(key);
  const rows = issues.filter((issue) => Number.isInteger(issue?.number) && named.test(String(issue.body ?? "")));
  if (rows.length === 0) return null;
  const oldest = rows.reduce((first, issue) => (issue.number < first.number ? issue : first));
  const count = Number.isInteger(oldest.comments) ? oldest.comments : 0;
  const comment = count === 0 ? null : await newestOrgComment({ github, repo, number: oldest.number, count });
  const holder = await holderOf(oldest);
  return { number: oldest.number, ...(holder === undefined ? {} : { holder }), ...(comment === null ? {} : { comment }) };
}

/**
 * The session named by the item's `session:` label, if it carries one. The prefix is the
 * vocabulary's, imported when asked (as `correct.mjs` does) so this file still loads outside a configured host, and `project-vocabulary.test.ts` refuses a copy in code.
 * @param issue the item, with its labels
 * @param issue.labels the labels the item carries
 */
async function holderOf(issue: { labels?: unknown; }): Promise<string | undefined> {
  const { SESSION_PREFIX } = await import("../../project/project-vocabulary.ts");
  const labels = Array.isArray(issue.labels) ? issue.labels : [];
  const names = labels.map((label) => String(label?.name ?? "")).filter((name) => name.startsWith(SESSION_PREFIX) && name.length > SESSION_PREFIX.length);
  return names.length === 0 ? undefined : names[0].slice(SESSION_PREFIX.length);
}

/**
 * The newest comment an org account left on one row. Comments list oldest first, so the newest are on the LAST page, which the listing's own `comments` count
 * names; a page with no org comment sends the walk one page back. `null` when the row has none.
 * @param options the GitHub reads, the repository, the row and its comment count
 * @param options.github the GitHub reads
 * @param options.repo the repository the row is in
 * @param options.number the row's number
 * @param options.count how many comments the row has
 */
async function newestOrgComment({ github, repo, number, count }: Repo & { number: number; count: number; }): Promise<NonNullable<import("./stall.ts").FixRow["comment"]> | null> {
  for (let page = Math.ceil(count / COMMENTS_PER_PAGE); page >= 1; page -= 1) {
    const newest = await newestOrgCommentOnPage({ github, repo, number }, page);
    if (newest !== null) return newest;
  }
  return null;
}

async function newestOrgCommentOnPage({ github, repo, number }: Repo & { number: number; }, page: number): Promise<NonNullable<import("./stall.ts").FixRow["comment"]> | null> {
  const comments = asArray(await github.api(`repos/${repo}/issues/${number}/comments?per_page=${COMMENTS_PER_PAGE}&page=${page}`), "comments");
  const ours = comments.filter((comment) => ORG_LOGINS.includes(String(comment?.user?.login)) && typeof comment?.body === "string");
  if (ours.length === 0) return null;
  const newest = ours.reduce((latest, comment) => (Date.parse(comment.created_at) > Date.parse(latest.created_at) ? comment : latest));
  return { author: newest.user.login, at: Date.parse(newest.created_at), text: newest.body };
}

/**
 * Control's hourly drift record, as `fleet-watch` mirrors it onto this host (`runs/fleet-drift-mirror.json`): `{ readAt, record }`, `readAt` the epoch ms of the look
 * that wrote it. **Only names are kept: the box, the field, what it has and what the manifest wants. Nothing else of the record crosses**, so an address could not reach a
 * message even if the record held one. A MISSING mirror throws, and so does a record that is `{}` (the hourly check has not written one yet) or lacks the shape: each is
 * "could not ask", never an all-clear. A manifest the check could not read (`unreadable` is a string) fails the check as a difference does.
 * @param options where the mirror is
 * @param options.path the mirrored drift file
 */
export function readFleetDrift({ path }: { path: string; }): import("./incidents.ts").FleetDriftReading {
  const stored = JSON.parse(readFileSync(path, "utf8"));
  const record = stored?.record;
  if (!isDriftRecord(record)) {
    throw new TypeError(`${path}: a mirrored drift record was expected (the hourly check has not written one, or the file is not one)`);
  }
  const differences = record.differences.map(driftDifference);
  if (differences.some((difference: unknown) => difference === null)) throw new TypeError(`${path}: a difference in the record is not a box, a field and what the manifest wants`);
  return { readAt: stored.readAt, checkedAt: record.checkedAt, firstSeenAt: record.firstSeenAt, unreadable: record.unreadable !== null,
    reachable: record.reachable, total: record.total, differences, carryLost: record.carryLost.map(workerName) };
}

/**
 * One difference cut to names, or `null`: an entry that is not a box, a field and what the manifest wants is a record this reader does not understand.
 * @param entry one difference, as the record lists it
 */
function driftDifference(entry: Record<string, unknown>): import("./incidents.ts").FleetDriftDifference | null {
  const box = typeof entry?.box === "string" ? workerName(entry.box) : "";
  if (box === "" || !hasDifferenceFacts(entry)) return null;
  return { box, field: entry.field as string, has: entry.has as string | null, wants: entry.wants as string, carried: entry.carried as boolean };
}

/**
 * The work-tick unit: `failed` is systemd's own state and `failedAt` when it entered it; `lastRunAt` is when the unit last RAN (systemd's
 * `InactiveEnterTimestamp`, which a tick that died moves exactly as a good one); `lastRecordAt` is when a tick last COMPLETED,
 * from the record `work-tick.ts` writes only at the end of `main()`. `lastRunAt` is kept apart so the incident can say the ticks are still starting and not finishing.
 * A record that is absent or unreadable THROWS: no tick known to have completed is not a clean reading. `work-tick.service` declares `SuccessExitStatus=0 1 2`, so a quiet or partial tick is not a failure and `failed`
 * means the gate really crashed (exit 70).
 * @param options the unit and how it is read
 * @param options.unit the work-tick unit's name, or undefined when the project declares none
 * @param options.systemctl the systemctl call that reads the unit
 * @param options.recordPath the completion record `work-tick.ts` writes
 */
export async function readGateUnit({ unit, systemctl, recordPath }: { unit: string | undefined; systemctl: (argv: string[]) => Promise<string>; recordPath: string; }): Promise<import("./incidents.ts").GateUnitReading> {
  if (unit === undefined) throw new TypeError("the work-tick unit's name is not known (no `units.prefix` in the project declaration)");
  const text = await systemctl(["--user", "show", unit, "--timestamp=unix", "-p", SYSTEMD_PROPERTIES]);
  const properties = parseProperties(text);
  if (properties.ActiveState === undefined) throw new TypeError(`systemctl show ${unit} printed no ActiveState`);
  const failed = properties.ActiveState === "failed";
  const lastRunAt = unixMilliseconds(properties.InactiveEnterTimestamp, "InactiveEnterTimestamp");
  const lastRecordAt = readCompletion(recordPath).at;
  return failed ? { failed, failedAt: unixMilliseconds(properties.StateChangeTimestamp, "StateChangeTimestamp"), lastRunAt, lastRecordAt } : { failed, lastRunAt, lastRecordAt };
}

/**
 * Reads `systemctl show` output, `Key=value` per line.
 * @param text the `systemctl show` output
 */
function parseProperties(text: string): Record<string, string> {
  return Object.fromEntries(text.split("\n").filter((line) => line.includes("=")).map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]));
}

/**
 * Reads a systemd time printed with `--timestamp=unix`, as `@<seconds>`; empty or `@0` is a time the unit never had.
 * @param text the time as systemd printed it
 * @param field the property's name, for the error
 */
function unixMilliseconds(text: string | undefined, field: string): number {
  const seconds = /^@(\d+)$/.exec(text ?? "")?.[1];
  if (seconds === undefined || Number(seconds) === 0) throw new RangeError(`${field}: systemd has no such time (${JSON.stringify(text)})`);
  return Number(seconds) * MS_PER_SECOND;
}

/**
 * Recent completed runs of every workflow, each with its annotations, for the `Resource not accessible` check. Only a FAILED run is asked for its
 * annotations, and a completed run's never change, so they are kept by run id and read once. A failed run whose annotations could not be read this
 * time THROWS rather than reading as "no annotation": a run unread is not a run clear, and a clear would send "cleared" for a thing nobody checked.
 * @param options the GitHub reads, the repository and the state directory
 * @param options.github the GitHub reads
 * @param options.repo the repository the runs are in
 * @param options.stateDir the directory the annotations cache is kept in
 */
export async function readCiRuns({ github, repo, stateDir }: Repo & { stateDir: string; }): Promise<Record<string, any>[]> {
  const body = await github.api(`repos/${repo}/actions/runs?status=completed&per_page=${CI_RUNS_WINDOW}`);
  const runs = asArray(body?.workflow_runs, "workflow_runs");
  const { known, unreadCount } = await readRunAnnotations({ github, repo, runs, stateDir });
  if (unreadCount > ANNOTATION_READS_PER_RUN) {
    throw stillReading(`${unreadCount - ANNOTATION_READS_PER_RUN} failed run(s) have no annotations read yet (${ANNOTATION_READS_PER_RUN} are read per run)`);
  }
  return runs.map((run) => ({ ...run, annotations: (known[run.id] ?? []).map((message: string) => ({ message })) }));
}

async function readRunAnnotations({ github, repo, runs, stateDir }: Repo & { runs: Record<string, any>[]; stateDir: string; }): Promise<{ known: Record<string, any>; unreadCount: number; }> {
  const store = jsonStore(join(stateDir, ANNOTATIONS_FILE));
  const known = store.read();
  const unread = runs.filter((run) => run.conclusion === "failure" && known[run.id] === undefined);
  try {
    for (const run of unread.slice(0, ANNOTATION_READS_PER_RUN)) known[run.id] = await annotationsOf({ github, repo, run });
    return { known, unreadCount: unread.length };
  } finally {
    store.write(Object.fromEntries(runs.filter((run) => known[run.id] !== undefined).map((run) => [run.id, known[run.id]])));
  }
}

/**
 * The messages of one failed run's annotations: its failed jobs, then each job's annotations. A permission refusal is written on the job.
 * @param options the GitHub reads, the repository and the run
 * @param options.github the GitHub reads
 * @param options.repo the repository the run is in
 * @param options.run the failed run
 */
async function annotationsOf({ github, repo, run }: Repo & { run: Record<string, any>; }): Promise<string[]> {
  const jobs = asArray((await github.api(`repos/${repo}/actions/runs/${run.id}/jobs?per_page=100`))?.jobs, "jobs");
  const messages = [];
  for (const job of jobs.filter((candidate) => candidate.conclusion === "failure")) {
    const notes = asArray(await github.api(`repos/${repo}/check-runs/${job.id}/annotations?per_page=100`), "annotations");
    messages.push(...notes.map((note) => String(note?.message ?? "")));
  }
  return messages;
}

/**
 * A small JSON file of `{ key: value }`. A missing file is empty (the first run). What it holds is a cache, so the cost of losing it is a re-read.
 * @param path the cache file
 */
function jsonStore(path: string) {
  return {
    read(): Record<string, any> {
      const text = textIfPresent(path);
      if (text === undefined) return {};
      const parsed = JSON.parse(text);
      return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    },
    write(value: Record<string, any>) { replaceFile(path, `${JSON.stringify(value)}\n`); },
  };
}

function textIfPresent(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return undefined;
    throw error;
  }
}

/**
 * Atomic: a reader never sees half a file, and a crash leaves the old one.
 * @param path the file to replace
 * @param text the new contents
 */
function replaceFile(path: string, text: string) {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, text);
  renameSync(temporary, path);
}

export async function readTrunkRuns({ github, repo, workflow = "trunk.yml" }: Repo & { workflow?: string; }): Promise<Record<string, any>[]> {
  const body = await ifTheRepositoryHasIt({ github, repo, workflow }, () => github.api(`repos/${repo}/actions/workflows/${workflow}/runs?branch=main&per_page=${TRUNK_RUNS_WINDOW}`));
  return asArray(body?.workflow_runs, "workflow_runs");
}

/**
 * The newest merge into `main`, by the pull request's own `merged_at`. NOT the newest commit: `main` carries "Merge origin/main into <branch>"
 * commits that came in with a branch, and a clock built on them would read a merge that never happened. Closed pulls come back by last
 * update, which a merge sets, so the newest merge is among the first of them.
 * @param options the GitHub reads and the repository
 * @param options.github the GitHub reads
 * @param options.repo the repository the pulls are in
 */
export async function readLastMerge({ github, repo }: Repo): Promise<number> {
  const pulls = asArray(await github.api(`repos/${repo}/pulls?state=closed&base=main&sort=updated&direction=desc&per_page=${MERGED_PULLS_WINDOW}`), "pulls");
  const merged = pulls.map((pull) => Date.parse(pull?.merged_at)).filter(Number.isFinite);
  if (merged.length === 0) throw new RangeError(`none of the ${MERGED_PULLS_WINDOW} most recently updated closed pull requests was merged, so no merge time is known`);
  return Math.max(...merged);
}
