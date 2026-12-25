// @ts-check
/**
 * The queue beside the ledger: a WRITE that GitHub refused for a rate limit is held by `plugins/github/wrapper/gh` in `<config dir>/refused-queue` and made again after the reset. The wrapper writes the files, and this file reads, retries and clears them.
 */

import { HOUR_MS, NONE } from "./parse-ledger.ts";
import { writeFileSync, readdirSync, existsSync, readFileSync, renameSync, rmSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { rows } from "../plugins/rows.ts";
import { poolFromHeaders } from "../gh/api-pool.ts";
import { graphqlPoolProbe } from "../ticket-port/graphql-pool-probe.ts";
import { corePoolProbe } from "../ticket-port/core-pool-probe.ts";

/** The exit status `plugins/github/wrapper/gh` returns for a call it has queued: "held, not sent", which is neither success nor failure (EX_TEMPFAIL). */
export const QUEUED_EXIT = 75;
export const QUEUE_DIR = "refused-queue";
const RETRY_BASE_SECONDS = 120;
const RETRY_CAP_SECONDS = 3600;
const MAX_QUEUED_AGE_MS = 6 * HOUR_MS;
const MAX_RETRIES_PER_TICK = 10;
const RETRY_TIMEOUT_MS = 60_000;

type RefusalKind = "primary" | "secondary";

/** `plugins/github/wrapper/gh` greps the same two phrases lists (`rate_limit_kind`); `wrapper-queues-refused-writes.e2e.test.ts` feeds both the same fixtures so they cannot drift apart unseen. */
export const SECONDARY_REFUSAL = /secondary rate limit|abuse detection|submitted too quickly/i;
export const PRIMARY_REFUSAL = /api rate limit (?:already )?exceeded|rate limit exceeded|HTTP 429/i;

export type QueuedCall = {
  id: string; dir: string; argv: string[]; then: string[][]; queuedAtS: number; resetAtS: number; attempts: number;
  kind: RefusalKind; resource: string; cwd: string; workspace: string; session: string;
};

/**
 * A call's arguments are NUL-separated, since a body holds newlines that no line format can carry.
 * @param text the contents of an argv or follow-up file
 * @returns the arguments, where the last NUL ends the final argument and starts none
 */
const argvOf = (text: string): string[] => (text === "" ? [] : text.replace(/\0$/, "").split("\0"));

/**
 * The entries whose reset has passed at `nowMs`: the gate asks nothing of GitHub to find them.
 * @param calls the queued calls to filter
 * @param nowMs the time now, in milliseconds
 */
export const dueCalls = (calls: QueuedCall[], nowMs: number): QueuedCall[] => calls.filter((c) => c.resetAtS * 1000 <= nowMs);

/**
 * Attach follow-up calls to a queued one: they run after it succeeds, in order, and never when it did not (`pr:open`'s arm and label
 * of a PR that does not exist yet). A follow-up that fails is reported and does not stop the ones after it.
 * @param entry the queued call the follow-ups attach to
 * @param entry.dir the queue directory the call is in
 * @param entry.id the call's id, which names its files
 * @param steps the follow-up calls, each an argv to make after the call succeeds
 */
export function attachFollowUps({ dir, id }: { dir: string; id: string; }, steps: string[][]) {
  steps.forEach((step, n) => writeFileSync(join(dir, `${id}.then.${n + 1}`), step.map((a) => `${a}\0`).join("")));
}

const filesOf = (dir: string, id: string) => readdirSync(dir).filter((name) => name.startsWith(`${id}.`));

type RunResult = { status: number | null; stderr: string; stdout?: string };
export type RunQueued = (call: QueuedCall, argv: string[]) => RunResult;
/** The refused pool's `x-ratelimit-remaining` for a call's account, or null when there is no answer. {@link poolLeftOfQueued} reads it through the run that makes the call, so the probe goes as the same account. */
export type PoolLeftOf = (call: QueuedCall, stderr: string) => number | null;
const NO_READING: PoolLeftOf = () => null;
type RetryEvent = "completed" | "requeued" | "failed";
type RetryOutcome = { id: string; command: string; event: RetryEvent; detail: string };

const firstLine = (text: string) => (text.split("\n").find((line) => line.trim() !== "") ?? "").trim().slice(0, 160);
const commandOf = (argv: string[]) => argv.slice(0, 2).join(" ");

/** The most a queued call may print: `spawnSync`'s own default, which this retry has always run under. */
const RETRY_MAX_BUFFER = 1024 * 1024;

/**
 * Makes the call as the account whose queue it is, from the directory it was asked in, with its session and workspace set so a comment carries the role that wrote it. The code host's runner never throws, so a call that could not start or was cut has no status, and its stderr says why.
 * @param call the queued call to make
 * @param argv the arguments to make it with
 */
export const spawnQueued: RunQueued = (call, argv) => {
  if (call.cwd !== "" && !existsSync(call.cwd)) return { status: 1, stderr: `the directory the call was made from is gone: ${call.cwd}` };
  const stdinPath = join(call.dir, `${call.id}.stdin`);
  const env: Record<string, string> = { GH_CONFIG_DIR: dirname(call.dir), A11Y_GH_QUEUE_RETRY: "1" };
  if (call.workspace !== NONE) env.HERDR_WORKSPACE_ID = call.workspace;
  if (call.session !== NONE) env.CLAUDE_CODE_SESSION_ID = call.session;
  if (call.argv[0] === "pr" && call.argv[1] === "create") env.A11Y_PR_OPEN = "1";
  const run = rows().answeringRunnerWith({ ...(call.cwd === "" ? {} : { cwd: call.cwd }), env, timeoutMs: RETRY_TIMEOUT_MS, maxBuffer: RETRY_MAX_BUFFER });
  const result = run(argv, { input: existsSync(stdinPath) ? readFileSync(stdinPath, "utf8") : "" });
  return { status: result.status, stderr: result.stderr, stdout: result.stdout };
};

/**
 * Reads the refused pool's `x-ratelimit-remaining` the way `plugins/github/wrapper/gh` does, and only when a refusal is diagnosed. The probe is sent through `run`, so it goes as the call's own account, and this file keeps its one spawn site; `null` when there is no answer.
 * @param run the runner that sends the probe
 */
export function poolLeftOfQueued(run: RunQueued): PoolLeftOf {
  return (call, stderr) => {
    const probe = probeFor(stderr);
    return probe === null ? null : poolFromHeaders(probe, (args) => run(call, args).stdout ?? "")?.remaining ?? null;
  };
}

/**
 * The probe for the pool a refusal names, or `null` when it cannot be had: both pools' probes are the code host's (`corePoolProbe`, `graphqlPoolProbe`), and a code host that cannot be loaded is no answer, which the queue
 * retry reads as it reads a pool that gave none, and never as a reason to stop retrying what GitHub refused.
 * @param stderr the stderr of the refused call, which names the pool
 */
function probeFor(stderr: string): string[] | null {
  try {
    return [...(/graphql/i.test(stderr) ? graphqlPoolProbe() : corePoolProbe())];
  } catch {
    return null;
  }
}

/**
 * Makes each due call, oldest first, at most `limit` per tick. Nothing here asks GitHub whether the limit
 * is over; the call itself is the question, and a refusal costs nothing.
 * @param dir a queue directory
 * @param deps the clock, the runner, the refused-pool reader and the tick's limit
 * @param deps.nowMs the time now, in milliseconds
 * @param deps.run the runner each call is made through
 * @param deps.poolLeftOf reads the refused pool, defaulting to no reading
 * @param deps.limit the most calls made per tick
 */
export function retryDue(dir: string, { nowMs, run, poolLeftOf = NO_READING, limit = MAX_RETRIES_PER_TICK }: { nowMs: number; run: RunQueued; poolLeftOf?: PoolLeftOf; limit?: number; }): RetryOutcome[] {
  return dueCalls(readQueue(dir), nowMs).slice(0, limit).map((call) => attemptCall(call, { nowMs, run, poolLeftOf }));
}

/**
 * An entry is listed by its `.meta` file, which is written last and renamed into place, so an entry without one is a torn write and is skipped.
 * @param dir the queue directory
 * @returns every whole entry of the directory, oldest first; an absent directory is an empty queue
 */
export function readQueue(dir: string): QueuedCall[] {
  if (!existsSync(dir)) return [];
  const calls: QueuedCall[] = [];
  for (const name of readdirSync(dir).filter((n) => n.endsWith(".meta"))) {
    const call = readEntry(dir, name.slice(0, -".meta".length));
    if (call !== null) calls.push(call);
  }
  return calls.sort((a, b) => a.queuedAtS - b.queuedAtS || a.id.localeCompare(b.id));
}

/**
 * @param dir the queue directory
 * @param id the call's id, which names its files
 * @returns null for an entry that is not whole (no argv, or a number that is not one): skipped, never guessed at
 */
function readEntry(dir: string, id: string): QueuedCall | null {
  const argvPath = join(dir, `${id}.argv`);
  if (!existsSync(argvPath)) return null;
  const meta = metaOf(readFileSync(join(dir, `${id}.meta`), "utf8"));
  const [queuedAtS, resetAtS, attempts] = [Number(meta.queuedAt), Number(meta.resetAt), Number(meta.attempts ?? 0)];
  if (![queuedAtS, resetAtS, attempts].every(Number.isFinite)) return null;
  const argv = argvOf(readFileSync(argvPath, "utf8"));
  if (argv.length === 0) return null;
  return { id, dir, argv, then: followUpsOf(dir, id), queuedAtS, resetAtS, attempts,
    kind: meta.kind === "secondary" ? "secondary" : "primary", resource: meta.resource ?? NONE, cwd: meta.cwd ?? "",
    workspace: meta.workspace ?? NONE, session: meta.session ?? NONE };
}

/**
 * @param text the contents of a `.meta` file
 * @returns the `key<TAB>value` lines of the file, by key
 */
function metaOf(text: string): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const line of text.split("\n")) {
    const tab = line.indexOf("\t");
    if (tab > 0) fields[line.slice(0, tab)] = line.slice(tab + 1);
  }
  return fields;
}

/**
 * The `then` files of one entry, in the order they were attached.
 * @param dir the queue directory
 * @param id the call's id, which names its files
 */
function followUpsOf(dir: string, id: string): string[][] {
  const prefix = `${id}.then.`;
  return readdirSync(dir).filter((name) => name.startsWith(prefix))
    .sort((a, b) => Number(a.slice(prefix.length)) - Number(b.slice(prefix.length)))
    .map((name) => argvOf(readFileSync(join(dir, name), "utf8")));
}

/**
 * Makes one due call, once. A refused write has changed nothing on GitHub, so it is safe to make again; any OTHER failure ends it, since the same call would fail the same way.
 * @param call the queued call to make
 * @param deps the clock, the runner and the refused-pool reader
 * @param deps.nowMs the time now, in milliseconds
 * @param deps.run the runner the call is made through
 * @param deps.poolLeftOf reads the refused pool
 */
function attemptCall(call: QueuedCall, { nowMs, run, poolLeftOf }: { nowMs: number; run: RunQueued; poolLeftOf: PoolLeftOf; }): RetryOutcome {
  const command = commandOf(call.argv);
  if (nowMs - call.queuedAtS * 1000 > MAX_QUEUED_AGE_MS) {
    failEntry(call, `queued ${new Date(call.queuedAtS * 1000).toISOString()}, more than ${MAX_QUEUED_AGE_MS / HOUR_MS} hours before this retry: a write that old is not made on a guess`);
    return { id: call.id, command, event: "failed", detail: "too old to make" };
  }
  const result = run(call, call.argv);
  if (result.status === 0) return completedOutcome(call, command, run);
  if (result.status !== null && refusalKind(result.stderr) !== null) return requeuedOutcome(call, command, { nowMs, stderr: result.stderr, poolLeftOf });
  return failedOutcome(call, command, result);
}

function completedOutcome(call: QueuedCall, command: string, run: RunQueued): RetryOutcome {
  const failures = runFollowUps(call, run);
  removeEntry(call.dir, call.id);
  return { id: call.id, command, event: "completed", detail: failures.length === 0 ? `after ${call.attempts + 1} attempt(s)` : `after ${call.attempts + 1} attempt(s); follow-up(s) FAILED: ${failures.join("; ")}` };
}

function requeuedOutcome(call: QueuedCall, command: string, { nowMs, stderr, poolLeftOf }: { nowMs: number; stderr: string; poolLeftOf: PoolLeftOf }): RetryOutcome {
  const kind = refusalKind(stderr, SECONDARY_REFUSAL.test(stderr) ? null : poolLeftOf(call, stderr)) ?? call.kind;
  const wait = Math.min(RETRY_CAP_SECONDS, RETRY_BASE_SECONDS * 2 ** (call.attempts + 1));
  requeue({ ...call, kind }, Math.floor(nowMs / 1000) + wait);
  return { id: call.id, command, event: "requeued", detail: `refused again (${firstLine(stderr)}); next attempt in ${wait}s` };
}

function failedOutcome(call: QueuedCall, command: string, result: RunResult): RetryOutcome {
  const why = result.status === null ? `no exit status (${firstLine(result.stderr) || "timed out or was killed"}): it may have been sent, so it is not made again` : `exit ${result.status}: ${firstLine(result.stderr)}`;
  failEntry(call, why);
  return { id: call.id, command, event: "failed", detail: why };
}

/**
 * Runs the follow-ups of a call that succeeded; each failure is named and the rest still run.
 * @param call the call that succeeded
 * @param run the runner the follow-ups are made through
 * @returns the failures
 */
function runFollowUps(call: QueuedCall, run: RunQueued): string[] {
  const failures: string[] = [];
  for (const step of call.then) {
    const result = run(call, step);
    if (result.status !== 0) failures.push(`${commandOf(step)} (exit ${result.status ?? "none"}: ${firstLine(result.stderr)})`);
  }
  return failures;
}

/**
 * Rewrites the meta of a call that was refused again: a later reset and one more attempt; the temp file is renamed into place.
 * @param call the call that was refused again
 * @param resetAtS the time of its next attempt, in seconds
 */
function requeue(call: QueuedCall, resetAtS: number) {
  const meta = { queuedAt: call.queuedAtS, resetAt: resetAtS, attempts: call.attempts + 1, kind: call.kind, resource: call.resource, cwd: call.cwd, workspace: call.workspace, session: call.session };
  const text = Object.entries(meta).map(([k, v]) => `${k}\t${String(v).replace(/[\t\n]/g, " ")}\n`).join("");
  writeFileSync(join(call.dir, `${call.id}.meta.tmp`), text);
  renameSync(join(call.dir, `${call.id}.meta.tmp`), join(call.dir, `${call.id}.meta`));
}

/**
 * An entry leaves the queue by name, whole: every file of it goes, the `.meta` first so a half-removed one is never read as an entry.
 * @param dir the queue directory
 * @param id the call's id, which names its files
 */
function removeEntry(dir: string, id: string) {
  rmSync(join(dir, `${id}.meta`), { force: true });
  for (const name of filesOf(dir, id)) rmSync(join(dir, name), { force: true });
}

/**
 * A write that will not be made is kept in `failed/` with its reason beside it, since a person may still want to read it, and it is never made on a guess.
 * @param call the call that will not be made
 * @param reason why it will not be made
 */
function failEntry(call: QueuedCall, reason: string) {
  const failed = join(call.dir, "failed");
  mkdirSync(failed, { recursive: true });
  writeFileSync(join(failed, `${call.id}.why`), `${reason}\n`);
  for (const name of filesOf(call.dir, call.id).filter((n) => !n.endsWith(".meta"))) renameSync(join(call.dir, name), join(failed, name));
  removeEntry(call.dir, call.id);
}

/**
 * @param stderr the stderr the refused `gh` call wrote
 * @param poolLeft the refused pool's `x-ratelimit-remaining`, read the same way `plugins/github/wrapper/gh` reads it (`pool_probe`), or null when no head said
 * @returns what kind of rate limit `gh`'s stderr reports, or null: any other failure is NOT retried.
 * An hourly phrase with calls left in its pool is a per-minute refusal, so it is secondary; a pool at zero is primary.
 */
export function refusalKind(stderr: string, poolLeft: number | null = null): RefusalKind | null {
  if (SECONDARY_REFUSAL.test(stderr)) return "secondary";
  if (!PRIMARY_REFUSAL.test(stderr)) return null;
  return poolLeft !== null && poolLeft > 0 ? "secondary" : "primary";
}
