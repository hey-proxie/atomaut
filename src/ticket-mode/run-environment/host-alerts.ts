// @ts-check
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { lstat, readdir } from "node:fs/promises";
import { join } from "node:path";
import { HANG_CONF_PATH, hangConfigFindings, realHostReads } from "../../host/hang-settings.ts";
import type { HostReads } from "../../host/hang-settings.types.ts";
import { DECLARATION_IN_SETTINGS, settingsRootsIn } from "../../lib/settings-root.ts";
import { LEGACY_TMP_ROOT } from "./legacy-tmp.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { hostFilePath } from "../settings/settings.ts";
import { log } from "../pool/pool-state.ts";
import { TmpHistory } from "./tmp-entry-readings.ts";
import { loginSentence } from "../claude-account/claude-login.ts";
import { projectCheckoutAlerts } from "../project-checkout/reading.ts";
import type { CheckoutAlert } from "../project-checkout/reading.types.ts";
import { defaultGit } from "../worktree-ready/worktree.ts";

/** The least time between two reads of the host: the instance ticks every 30 s, and a request to the board wakes a tick sooner. */
export const HOST_ALERTS_EVERY_MS = 60_000;

/** The most entries `/tmp` may hold before the board says so: the chairman's limit (A11-279). */
export const TMP_ENTRY_LIMIT = 1_000;

/**
 * The janitor that clears `/tmp`, named in the alert so a person reads which job to look at (A11-348): the units `host/tmp-prune.*.in` ship, under the project's unit prefix, so the name is one the
 * host has (HEY-35), `prefix` being that one. The service's user journal holds the `tmp-entries:` count of every run. A project that declares no units has no such job, and nothing is said of one.
 */
const pruningJobSentence = (prefix: string | undefined): string => (prefix === undefined ? ""
  : ` ${prefix}tmp-prune.timer removes the entries of the agent user that nothing has written for 24 hours and no running process holds; if the count stays up, read \`journalctl --user -u ${prefix}tmp-prune.service\`.`);

/** How far back an entry of `/tmp` is "still being written": the alert names the prefixes of the entries modified in this time (A11-303). */
export const TMP_WRITERS_WINDOW_MS = 60 * 60_000;

/** How many prefixes the alert names. */
export const TMP_WRITERS_NAMED = 5;

/** The most entries of `/tmp` whose age is read for the alert, in batches of {@link TMP_WRITERS_BATCH}: the count is of the whole directory, the writers are named from this many. */
export const TMP_WRITERS_EXAMINED = 10_000;
const TMP_WRITERS_BATCH = 64;

/** The longest `journalctl` is given: the read runs inside the tick, which waits for it. */
const JOURNAL_CALL_MS = 5_000;

/** The longest any one read of the host is waited for (`deps.hostReadMs` when a test gives another). A `readdir` cannot be cancelled, and the stall of 2026-10-25 was a listing of `/tmp` that did not return: the tick, which waits for the reads, must not wait for ever. */
export const HOST_READ_MS = 5_000;

/** One condition of the host, as the board words it: a stable id, the sentence, and when it began (ms since the epoch). */
export type HostAlert = Readonly<{ id: string; sentence: string; since: number }>;

/** One prefix of the names in `/tmp`, as `ae-pw-*`, and how many entries modified lately carry it. */
export type TmpWriter = Readonly<{ prefix: string; count: number }>;

/** What the reads last found of the host; null where nothing is to be said (not read yet, or nothing wrong). `softLockupAt`: when this boot's first soft lockup was logged. `hangSettings`: the sentence of what differs. `tmpWriters`: the prefixes of the entries of `/tmp` modified in the last hour, read only while `/tmp` is over its limit. */
type HostReading = { tmpEntries: number | null; tmpWriters: readonly TmpWriter[] | null; softLockupAt: number | null; hangSettings: string | null; projectCheckouts: readonly CheckoutAlert[] | null };

/** The host's reads, each asked on its own so a failing one does not hide the others. Injected: the instance passes {@link liveHostAlertReads}. `tmpWriters` is asked for the entries modified since the time it is given, and only when `/tmp` is over its limit. `unitPrefix` is what the project's units are named under. */
export type HostAlertReads = Readonly<{ unitPrefix?: string; tmpEntries: () => Promise<number>; tmpWriters?: (since: number) => Promise<readonly TmpWriter[]>; softLockupAt: () => Promise<number | undefined>; hangSettings: () => string | undefined; projectCheckouts?: () => Promise<readonly CheckoutAlert[]> }>;

/** What the pool keeps of the host's alerts between passes. */
export type HostAlertState = { at: number | null; reading: HostReading; alerts: readonly HostAlert[]; since: Map<string, number>; said: Set<string>; pending: Promise<void> | null; tmpHistory: TmpHistory };

export const newHostAlertState = (): HostAlertState => ({ at: null, reading: { tmpEntries: null, tmpWriters: null, softLockupAt: null, hangSettings: null, projectCheckouts: null }, alerts: [], since: new Map(), said: new Set(), pending: null, tmpHistory: new TmpHistory() });

/** The machine's reads, `hostPath` being the host file that names the project: `/tmp`'s entries (one `readdir`, as `prune-tmp.ts` counts them) and, while it is over its limit, the prefixes of the entries of the last hour; this boot's kernel log, and the hang settings against the text hang-settings.ts holds. */
export function liveHostAlertReads(hostPath: string = hostFilePath()): HostAlertReads {
  return { unitPrefix: declaredUnitPrefix(hostPath), tmpEntries: async () => (await readdir(LEGACY_TMP_ROOT)).length, tmpWriters: (since) => tmpWritersIn(LEGACY_TMP_ROOT, since), softLockupAt: () => softLockupInJournal(), hangSettings: hangDifference, projectCheckouts: () => projectCheckoutAlerts({ hostPath, git: defaultGit }) };
}

/** The pruning job's prefix for the board: what the files say, or none, said in the log, when they cannot be read, since the board must still start. `hostPath` is the host file. */
function declaredUnitPrefix(hostPath: string): string | undefined {
  try {
    return primaryUnitPrefix(hostPath);
  } catch (error) {
    log(`the project's unit prefix could not be read, so the /tmp alert names no pruning job: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`);
    return undefined;
  }
}

/**
 * The `units.prefix` of the primary project the host file at `hostPath` names, or none when it names no primary (a ticket-only host) or the project has no `units`. READ FROM THE TWO FILES:
 * `host-config.ts` resolves a project when it is imported, which the board must not do.
 */
function primaryUnitPrefix(hostPath: string): string | undefined {
  const hostText = readFileSync(hostPath, "utf8");
  const { primary } = JSON.parse(hostText) as { primary?: string };
  const root = settingsRootsIn(hostText).find(({ id }) => id === primary)?.root;
  return root === undefined ? undefined : (JSON.parse(readFileSync(join(root, DECLARATION_IN_SETTINGS), "utf8")) as { units?: { prefix?: string } }).units?.prefix;
}

/**
 * The prefixes of the entries of `root` modified since `since`, who is still writing there. One `readdir` (the listing the count already makes), then an `lstat` of each of at most {@link TMP_WRITERS_EXAMINED} entries in
 * batches, so it neither holds the thread nor reads a directory of a million entries one by one; an entry that is gone by then is not counted.
 */
export async function tmpWritersIn(root: string, since: number): Promise<readonly TmpWriter[]> {
  const names = (await readdir(root)).slice(0, TMP_WRITERS_EXAMINED);
  const recent: string[] = [];
  for (let at = 0; at < names.length; at += TMP_WRITERS_BATCH) {
    const batch = await Promise.all(names.slice(at, at + TMP_WRITERS_BATCH).map((name) => recentEntry(root, name, since)));
    recent.push(...batch.filter((name): name is string => name !== null));
  }
  return topPrefixes(recent);
}

async function recentEntry(root: string, name: string, since: number): Promise<string | null> {
  try {
    return (await lstat(join(root, name))).mtimeMs >= since ? name : null;
  } catch {
    return null;
  }
}

/** The {@link TMP_WRITERS_NAMED} prefixes most of `names` carry, most first and by name among equals. PURE. */
export function topPrefixes(names: readonly string[]): readonly TmpWriter[] {
  const counts = new Map<string, number>();
  for (const prefix of names.map(prefixOf)) counts.set(prefix, (counts.get(prefix) ?? 0) + 1);
  return [...counts].map(([prefix, count]) => ({ prefix, count })).sort((a, b) => b.count - a.count || a.prefix.localeCompare(b.prefix)).slice(0, TMP_WRITERS_NAMED);
}

/**
 * The prefix a temporary name starts with, as its source leaves it: the leading words of the name, each ended by a `-`, `_` or `.`, up to three, and not the random tail `mkdtemp` adds. `ae-pw-Xk3j2L` is `ae-pw-*`,
 * `tmp.Xk3j2L` is `tmp.*`, and a name that starts with a number or a long token is `(other)`. A new leak then points at the test or tool that makes it. PURE.
 * @param name the temporary name, as it is in `/tmp`
 */
export function prefixOf(name: string): string {
  const words = name.split(/(?<=[-_.])/).filter((piece) => /[-_.]$/.test(piece));
  const leading: string[] = [];
  for (const word of words.slice(0, 3)) {
    if (!/^[A-Za-z][A-Za-z0-9]{0,7}[-_.]$/.test(word)) break;
    leading.push(word);
  }
  return leading.length === 0 ? "(other)" : `${leading.join("")}*`;
}

/**
 * What the hang settings differ in, as the hang findings of hang-settings.ts word it (with the root command that fixes it); `undefined` when they match or cannot be read (a read that was refused is not a difference). A host
 * with no `90-a11ign-hang.conf` has not been set up for it (a laptop, a CI runner), so it is not drifted; `host:check` still says so on the agents host.
 * @param reads the reads of the host's files, the machine's by default
 */
export function hangDifference(reads: HostReads = realHostReads): string | undefined {
  if (hangConfAbsent(reads)) return undefined;
  return hangConfigFindings(reads).find(({ problem }) => problem === "HANG SETTINGS DIFFER")?.detail;
}

function hangConfAbsent(reads: HostReads): boolean {
  try {
    reads.readFile(HANG_CONF_PATH);
    return false;
  } catch (cause) {
    return (cause as NodeJS.ErrnoException | null)?.code === "ENOENT";
  }
}

/** `journalctl` (found on `env`'s PATH, so a test puts a stand-in first) over this boot's kernel log for a soft lockup. `journalctl` exits 1 with nothing printed when no line matches: that is "none", while any other failure is an error. */
export function softLockupInJournal(env: NodeJS.ProcessEnv = process.env): Promise<number | undefined> {
  return new Promise((resolve, reject) => {
    execFile("journalctl", ["-k", "-b", "--grep", "soft lockup", "-q", "--no-pager", "-o", "short-unix"], { timeout: JOURNAL_CALL_MS, encoding: "utf8", env }, (error, stdout, stderr) => {
      const code = (error as { code?: unknown } | null)?.code;
      if (cleanExit(error, code, stderr)) resolve(firstLogTime(stdout));
      else reject(error);
    });
  });
}

/**
 * Whether `journalctl` exited clean: no error at all, or exit 1 with nothing printed, which is "no line
 * matched" rather than a failure.
 * @param error the error the call gave, when it gave one
 * @param code the error's exit code, when it had one
 * @param stderr what the call printed on standard error
 * @returns whether the call exited clean
 */
function cleanExit(error: unknown, code: unknown, stderr: string): boolean {
  return error === null || (code === 1 && stderr.trim() === "");
}

/**
 * The first time in `journalctl -o short-unix` output (`1792941622.123456 host kernel: ...`), in ms, or `undefined` for output with no line. PURE.
 * @param output what `journalctl` printed
 */
export function firstLogTime(output: string): number | undefined {
  const seconds = /^(\d+(?:\.\d+)?)\s/m.exec(output)?.[1];
  return seconds === undefined ? undefined : Math.round(Number(seconds) * 1000);
}

/** An alert before it has a time: its id and sentence, and the time the condition says of itself, when it does (a soft lockup's is its log line's). */
type Condition = Readonly<{ id: string; sentence: string; at?: number }>;

const SERVICE_NAME: Readonly<Record<string, string>> = { ui: "board", terminal: "terminal" };

/**
 * Bring the host's alerts up to date, in the tick after the serves were checked: the exposure's alerts at once, and the slow reads when {@link HOST_ALERTS_EVERY_MS} has passed since the last, started and NOT waited for. The
 * tick holds the board thread's whole pass (`pass.busy`), and a listing of `/tmp` or a `journalctl` that is slow would hold every later step of it; the alerts are a banner, which can wait for a read, and the pass cannot. A read
 * is not started while the last is still out, and never throws. {@link hostAlertsSettled} waits for it.
 * A pool made without `deps.hostAlertReads` (every test; the instance passes the machine's) reads nothing of the host, and shows the exposure's alerts alone.
 * @param ctx the pool's context
 */
export function refreshHostAlerts(ctx: PoolContext): void {
  const { hostAlertReads: reads } = ctx.deps;
  const state = ctx.hostAlerts;
  settle(ctx);
  if (reads === undefined || !readDue(ctx)) return;
  state.pending = readHost(ctx, reads).finally(() => { state.pending = null; });
}

/**
 * Recompute the alerts: a condition keeps the time it began at while it holds, and one that no longer holds is forgotten, so a later return begins again. Nothing is dismissed by hand, so no alert outlives its condition.
 * @param ctx the pool's context
 */
function settle(ctx: PoolContext): void {
  const { hostAlerts: state } = ctx;
  const conditions = [...readingConditions(state.reading, ctx.deps.hostAlertReads?.unitPrefix), ...serveConditions(ctx), ...loginConditions(ctx)];
  const began = state.since;
  state.since = new Map();
  state.alerts = conditions.map(({ id, sentence, at }): HostAlert => {
    const since = at ?? began.get(id) ?? ctx.now();
    state.since.set(id, since);
    return { id, sentence, since };
  });
}

/** The alerts the last `reading` raises, the pruning job named under `unitPrefix`. PURE. */
function readingConditions(reading: HostReading, unitPrefix: string | undefined): readonly Condition[] {
  const { tmpEntries, tmpWriters, softLockupAt, hangSettings, projectCheckouts } = reading;
  return [
    ...(tmpEntries !== null && tmpEntries > TMP_ENTRY_LIMIT ? [{ id: "tmp-entries", sentence: `/tmp holds ${tmpEntries.toLocaleString("en-US")} entries, over the ${TMP_ENTRY_LIMIT.toLocaleString("en-US")} it should stay under. Listing a directory that size stalled the host's kernel on 2026-10-25.${pruningJobSentence(unitPrefix)}${writersSentence(tmpWriters)}` }] : []),
    ...(softLockupAt === null ? [] : [{ id: "soft-lockup", at: softLockupAt, sentence: "The kernel logged a soft lockup this boot (a CPU stuck in the kernel for seconds). The host is not rebooted for one: look at the kernel log (journalctl -k -b --grep 'soft lockup')." }]),
    ...(hangSettings === null ? [] : [{ id: "hang-settings", sentence: hangSettings }]),
    ...(projectCheckouts ?? []).map(({ id, sentence }) => ({ id: `project-checkout:${id}`, sentence })),
  ];
}

/** What the alert says of who is writing to `/tmp`: the prefixes of the last hour's entries, or that there are none (then what is there is old, and the sweep is what clears it). Nothing when the writers were not read. PURE.
 * @param writers the prefixes of the last hour's entries, or null when they were not read
 */
function writersSentence(writers: readonly TmpWriter[] | null): string {
  if (writers === null) return "";
  if (writers.length === 0) return " Nothing in it was modified in the last hour: it is all old.";
  return ` Entries modified in the last hour start with ${writers.map(({ prefix, count }) => `${prefix} (${count.toLocaleString("en-US")})`).join(", ")}.`;
}

/** The alert the expired Claude login of the host raises in the pool `ctx` (HEY-120): the ticket's own sentence, from when the board first held on it, which goes when the hold does. PURE. */
function loginConditions(ctx: PoolContext): readonly Condition[] {
  const hold = ctx.store.get().claudeLogin;
  return hold === undefined ? [] : [{ id: "claude-login", at: hold.since, sentence: loginSentence(hold.host) }];
}

/**
 * The alerts the exposure's last check raises: a serve that is not in place and could not be put back, and a port another entry holds, which the board leaves alone. Each is the service's and clears when its serve is present. It reads the exposure the tick already holds, so a serve that comes back clears its alert in the same pass. PURE.
 * @param ctx the pool's context
 */
function serveConditions(ctx: PoolContext): readonly Condition[] {
  return ctx.exposure.checks.flatMap((check) => {
    const where = `${SERVICE_NAME[check.service] ?? check.service} serve${check.port === null ? "" : ` on port ${check.port}`}`;
    if (check.state === "refused") return [{ id: `serve:${check.service}`, sentence: `The ${where} is not in place, and the board could not put it back: ${check.why}. Terminal links stop working until it is.` }];
    if (check.state === "foreign") return [{ id: `serve:${check.service}`, sentence: `The ${where} is held by another entry, which the board leaves alone: ${check.why}.` }];
    return [];
  });
}

async function readHost(ctx: PoolContext, reads: HostAlertReads): Promise<void> {
  const { hostAlerts: state } = ctx;
  const startedAt = ctx.now();
  state.at = startedAt;
  const { reading } = state;
  const ms = readLimit(ctx);
  await readTmp(ctx, reads, startedAt);
  reading.softLockupAt = await attempt({ state, name: "the host's kernel log", read: async () => (await reads.softLockupAt()) ?? null, previous: reading.softLockupAt, ms });
  reading.hangSettings = await attempt({ state, name: "the host's hang settings", read: () => reads.hangSettings() ?? null, previous: reading.hangSettings, ms });
  if (reads.projectCheckouts !== undefined) reading.projectCheckouts = await attempt({ state, name: "the project checkouts", read: reads.projectCheckouts, previous: reading.projectCheckouts, ms });
  settle(ctx);
}

/** How long each read of the host is waited for in the pool `ctx`. */
function readLimit(ctx: PoolContext): number {
  return ctx.deps.hostReadMs ?? HOST_READ_MS;
}

/** `/tmp`'s count and, while it is over its limit, who is writing there, into `ctx`'s reading by `reads`. The count's read, `startedAt` then, also goes into the history, a failure as a failure. */
async function readTmp(ctx: PoolContext, reads: HostAlertReads, startedAt: number): Promise<void> {
  const { hostAlerts: state } = ctx;
  const { reading } = state;
  const ms = readLimit(ctx);
  const listing = await ask(reads.tmpEntries, ms, "the host's /tmp listing");
  state.tmpHistory.keep(ctx.settings.stateDir, startedAt, "value" in listing ? { count: listing.value } : listing);
  reading.tmpEntries = heldOr(state, listing, reading.tmpEntries);
  const over = reading.tmpEntries !== null && reading.tmpEntries > TMP_ENTRY_LIMIT;
  reading.tmpWriters = over && reads.tmpWriters !== undefined ? await attempt({ state, name: "the host's /tmp entries of the last hour", read: () => reads.tmpWriters!(ctx.now() - TMP_WRITERS_WINDOW_MS), previous: reading.tmpWriters, ms }) : null;
}

/** What one read, called `name`, answered: its value, or the first line of why it has none. */
type Answer<T> = Readonly<{ name: string } & ({ value: T } | { error: string })>;

/** `read`'s answer within `ms`, or why there is none; `name` is what the read is called. Never rejects. */
async function ask<T>(read: () => Promise<T> | T, ms: number, name: string): Promise<Answer<T>> {
  try {
    return { name, value: await withinMs(read, ms, name) };
  } catch (err) {
    return { name, error: err instanceof Error ? err.message.split("\n")[0] : String(err) };
  }
}

/**
 * The `answer`'s value, or `previous` when the read failed, saying so once per read in the board's `state`. A failed read is not an alert either, since the board cannot name what it did not see.
 * @param state the board's host alert state
 * @param answer the read's answer
 * @param previous the value kept when the read failed
 */
function heldOr<T>(state: HostAlertState, answer: Answer<T>, previous: T): T {
  if ("value" in answer) return answer.value;
  if (!state.said.has(answer.name)) {
    state.said.add(answer.name);
    log(`${answer.name} could not be read, so its alert keeps the last answer: ${answer.error}`);
  }
  return previous;
}

/**
 * Ask one read, and keep `previous` when it fails.
 * @param attempt the read to ask
 * @param attempt.state the board's host alert state
 * @param attempt.name what the read is called, for the log
 * @param attempt.read the read to ask
 * @param attempt.previous the value kept when the read fails
 * @param attempt.ms how long the read is waited for
 */
async function attempt<T>({ state, name, read, previous, ms }: { state: HostAlertState; name: string; read: () => Promise<T> | T; previous: T; ms: number }): Promise<T> {
  return heldOr(state, await ask(read, ms, name), previous);
}

/**
 * `read`'s answer, or a rejection when it has not answered in `ms`. The read itself is not cancelled; its answer is dropped.
 * @param read the read to wait for
 * @param ms how long to wait, in milliseconds
 * @param what what the read is called, for the rejection
 */
export function withinMs<T>(read: () => Promise<T> | T, ms: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`${what} did not answer in ${ms} ms`)), ms); });
  return Promise.race([Promise.resolve().then(read), late]).finally(() => clearTimeout(timer));
}

/**
 * Whether the slow reads are due: none is out, and {@link HOST_ALERTS_EVERY_MS} has passed since the last started (or none has). Listing `/tmp` and asking the kernel log are the costly reads, so they are not made on every tick.
 * @param given the pool's context
 * @param given.hostAlerts the host alert state
 * @param given.hostAlerts.at when the last read started, or null
 * @param given.hostAlerts.pending the read still out, or null
 * @param given.now the clock
 */
function readDue({ hostAlerts: { at, pending }, now }: PoolContext): boolean {
  return pending === null && (at === null || now() - at >= HOST_ALERTS_EVERY_MS);
}

/**
 * Settles once the host read that {@link refreshHostAlerts} last started has answered and the alerts are settled on it (at once when none is out). Never rejects.
 * @param ctx the pool's context
 */
export const hostAlertsSettled = (ctx: PoolContext): Promise<void> => ctx.hostAlerts.pending ?? Promise.resolve();
