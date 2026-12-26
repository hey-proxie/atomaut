// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the wrapper is RUN against a stub `gh-real` the test writes (`A11Y_GH_REAL`); no real `gh` starts and nothing reaches the network.
/**
 * (#1518) AN INSTALLATION REFUSED WHILE ITS HOURLY POOL HAS CALLS LEFT IS A SECONDARY (per-minute) LIMIT, and the installation's calls are PACED.
 *
 * The filer's reading: 26 refusals `API rate limit exceeded for installation ID 170075049` in 20:10Z to 20:19Z, while the pools read healthy, and
 * `plugins/github/wrapper/gh` and `gh-ledger.ts` both filed them as PRIMARY. Three claims, each with its positive control beside it:
 *   (a) the same refusal text is SECONDARY in the wrapper's queue and in `refusalKind` when the pool reads calls left, and PRIMARY when it reads zero;
 *   (b) 40 calls from three producers at once never have more than `A11Y_GH_PACE_INFLIGHT` (2) in flight, nor more than `A11Y_GH_PACE_PER_MINUTE`
 *       (4) starts in one window (1 s here, `A11Y_GH_PACE_WINDOW_MS`, 60 s by default). The control is the same calls with the bound lifted, and it overlaps.
 *       The starts are read from the wrapper's own record of its admissions, not from the stub's clock: a stub starts a little after its admission,
 *       by a lag that a loaded host makes longer than the window. The record is in monotonic milliseconds where `/proc/uptime` is available, with an epoch
 *       milliseconds fallback whose `%N` handling works with uutils `date` (A11-424);
 *   (c) a read refused for a secondary limit is not asked again that tick, and the next tick asks: that is the code host's `readUnlessRefused` (#1523), so its case is the plugin's (`plugins/github/rows/row-lifecycle/rows-by-label-refusal.test.ts`);
 *   (d) a queued call the gate RETRIES and sees refused again is filed as the refused pool reads now (`retryDue`, through `attemptCall`): secondary
 *       with calls left, primary at zero, and the pool is read once for an hourly phrase only;
 *   (e) the retry's reader (`poolLeftOfQueued`, run through `spawnQueued`) sends the wrapper's probe as the entry's own account, and reads the pool it answers, or nothing;
 *   (f) the gate's own tick (`ghQueueTick`) takes that reader by default: a queued call refused again on the tick is secondary with calls left, primary at zero.
 */
import { test } from "node:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { temporaryDirectory, temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { ghQueueTick } from "../../gh-ledger/queue-tick.ts";
import { poolLeftOfQueued, QUEUE_DIR, readQueue, refusalKind, retryDue, spawnQueued } from "../../gh-ledger/retry-queue.ts";
import { corePoolProbe } from "../../ticket-port/core-pool-probe.ts";
import { poolProbeAnswer as probeOf } from "../row-state/rows-by-label-fixtures.ts";
import type { FakeGhPaths, NoReadingInput, PoolReadingsInput, RefusingHostInput, Restore, RunStep, StartsAfterOptions } from "./gh-secondary-burst.types.ts";
import assert from "node:assert/strict";

const WRAPPER_TEXT = readFileSync(fileURLToPath(new URL("../../../plugins/github/wrapper/gh", import.meta.url)), "utf8");
const WRAPPER = (() => {
  const rendered = join(temporaryDirectoryForFile("gh-secondary-1518-"), "gh");
  writeFileSync(rendered, WRAPPER_TEXT.replaceAll(/@@([A-Za-z0-9]+)@@/g, "/nonexistent/$1"), { mode: 0o755 });
  return rendered;
})();

const INSTALLATION_REFUSAL = "gh: API rate limit exceeded for installation ID 170075049";
const SECONDARY_REFUSAL = "gh: You have exceeded a secondary rate limit. Please wait a few minutes before you try again. (HTTP 403)";

/**
 * A response head that names the pool's own counter, as GitHub answers a call that is `-i`. The counter's line is the fixture's, not written here:
 * the #2003 rule in `packaging/work-gate.test.ts` keeps the header's name in one module, and this file is one of the files it scans.
 * @param remaining the calls the pool has left
 */
const head = (remaining: number) => probeOf(remaining)
  .replace("HTTP/2 200", "HTTP/2.0 403 Forbidden")
  .replace("\n\n", () => `\nX-Ratelimit-Reset: ${Math.floor(Date.now() / 1000) + 1800}\n\n`);

/**
 * A host whose stub `gh-real` answers the wrapper's probe (`-i`) with `headers` and refuses every other call with the installation refusal. Its env is the
 * account's own: a config that names no role, so the pacing directory is `account`.
 */
function refusingHost({ headers }: RefusingHostInput) {
  const { root, cfg } = accountConfig("gh-secondary-1518-");
  writeFileSync(join(root, "headers"), headers);
  const stub = join(root, "gh-real");
  writeFileSync(stub, ["#!/bin/sh", `if [ "$2" = -i ]; then cat "${root}/headers"; exit 0; fi`, String.raw`printf '%s\n' '${INSTALLATION_REFUSAL}' >&2`, "exit 1", ""].join("\n"), { mode: 0o755 });
  const environment = wrapperEnvironment(root, cfg, stub);
  const run = () => spawnSync("sh", [WRAPPER, "issue", "comment", "1", "--body", "x"], { encoding: "utf8", env: environment, input: "", cwd: root });
  return { run, queue: join(cfg, QUEUE_DIR) };
}

/**
 * The environment every run of the wrapper here has: the account's own config, no read cache, and its ledger and pacing directory under `root`.
 * @param root the scratch directory the ledger and the pacing directory are under
 * @param config the account's config directory
 * @param stub the stub `gh-real` the wrapper calls
 */
function wrapperEnvironment(root: string, config: string, stub: string): Record<string, string> {
  return { PATH: process.env.PATH ?? "", A11Y_GH_REAL: stub, GH_CONFIG_DIR: config, HERDR_WORKSPACE_ID: "w9", A11Y_GH_READ_CACHE: "off", A11Y_GH_LEDGER: join(config, "gh-calls.tsv"), A11Y_GH_PACE_DIR: join(root, "pace") };
}

/**
 * A scratch root holding a config directory whose hosts file names the account, as an account's own config does.
 * @param prefix the start of the scratch directory's name
 */
function accountConfig(prefix: string) {
  const root = temporaryDirectory(prefix);
  const config = join(root, "cfg");
  mkdirSync(config);
  writeFileSync(join(config, "hosts.yml"), "github.com:\n    user: a11ign-ai-workers\n    oauth_token: not-a-token\n");
  return { root, cfg: config };
}

test("(a) an installation refused while its pool has calls left is SECONDARY, in the wrapper's queue and in refusalKind", () => {
  const host = refusingHost({ headers: head(4560) });
  const result = host.run();
  assert.equal(result.status, 75, `a refused write is queued (exit 75), read ${result.status}: ${result.stderr}`);
  const [call] = readQueue(host.queue);
  assert.equal(call.kind, "secondary", "the wrapper's queue files it as secondary");
  assert.equal(refusalKind(INSTALLATION_REFUSAL, 4560), "secondary", "refusalKind reads the same reading as secondary");
  const wait = call.resetAtS - Math.floor(Date.now() / 1000);
  assert.ok(wait >= 115 && wait <= 125, `a secondary limit waits two minutes, read ${wait} s`);
});

test("(a) POSITIVE CONTROL: the same text with the pool at zero stays PRIMARY, in both places", () => {
  const host = refusingHost({ headers: head(0) });
  assert.equal(host.run().status, 75);
  const [call] = readQueue(host.queue);
  assert.equal(call.kind, "primary", "a pool at zero is the hourly limit: primary");
  assert.equal(refusalKind(INSTALLATION_REFUSAL, 0), "primary");
  assert.equal(refusalKind(INSTALLATION_REFUSAL), "primary", "with no reading the phrase is still primary, as before");
});

const CALLS = 40;
const WINDOW_MS = 1000;
const PER_WINDOW = 4;
const IN_FLIGHT = 2;
/** How far a recorded admission may sit from this test's own clock and still be the same clock, in milliseconds. */
const CLOCK_SLACK_MS = 10 * 60 * 1000;
const HAS_PROC_UPTIME = (() => {
  try {
    readFileSync("/proc/uptime", "utf8");
    return true;
  } catch {
    return false;
  }
})();

function currentPaceClockMs(): number {
  if (!HAS_PROC_UPTIME) return Date.now();
  return Math.round(Number(readFileSync("/proc/uptime", "utf8").split(/\s+/, 1)[0]) * 1000);
}

/**
 * One pacing run: three chains of calls, each chain one producer's calls in turn, all started at once. Returns the stub's log in order (S when a
 * call starts, E when it ends) and the admissions the wrapper recorded, in its own clock.
 * The wrapper rewrites its `starts` file at every admission, pruned to the window it bounds, so a read every 5 ms sees every admission, and the most copies of one millisecond in a snapshot is how many were admitted then.
 * @param environment the variables the wrapper runs with, beyond the account's own
 */
async function pacedRun(environment: Record<string, string>) {
  const { root, cfg } = accountConfig("gh-pace-1518-");
  const log = join(root, "log");
  const stub = join(root, "gh-real");
  writeFileSync(stub, ["#!/bin/sh", String.raw`printf 'S\n' >> "${log}"`, "sleep 0.2", String.raw`printf 'E\n' >> "${log}"`, ""].join("\n"), { mode: 0o755 });
  const base = { ...wrapperEnvironment(root, cfg, stub), ...environment };
  const one = () => new Promise<number | null>((resolve) => {
    const child = spawn("sh", [WRAPPER, "issue", "view", "1"], { env: base, cwd: root, stdio: ["ignore", "ignore", "ignore"] });
    child.on("close", (code) => resolve(code));
  });
  const starts = join(root, "pace", "account", "starts");
  const admitted = new Map<number, number>();
  const poll = setInterval(() => {
    const lines = admissionLinesOf(starts);
    if (lines === null) return;
    const here = new Map<number, number>();
    for (const line of lines) here.set(Number(line), (here.get(Number(line)) ?? 0) + 1);
    for (const [ms, copies] of here) admitted.set(ms, Math.max(admitted.get(ms) ?? 0, copies));
  }, 5);
  const shares = [14, 13, 13];
  const chains = shares.map(async (share) => {
    const codes: (number | null)[] = [];
    for (let i = 0; i < share; i++) codes.push(await one());
    return codes;
  });
  const answers = await settleAll(chains, () => clearInterval(poll));
  const codes = answers.flat();
  const events = readFileSync(log, "utf8").split("\n").filter((line) => line !== "");
  const times = [...admitted].flatMap(([ms, copies]) => Array.from({ length: copies }, () => ms)).toSorted((a, b) => a - b);
  return { codes, events, admitted: times };
}

function admissionLinesOf(starts: string): string[] | null {
  try {
    return readFileSync(starts, "utf8").split("\n").filter((line) => line !== "");
  } catch {
    return null;
  }
}

/**
 * The most calls in flight at once, read off the stub's log in the order it was written.
 * @param events the stub's log lines, S for a start and E for an end
 */
function peakInFlight(events: string[]): number {
  let running = 0;
  let peak = 0;
  for (const event of events) {
    running += event.startsWith("S") ? 1 : -1;
    peak = Math.max(peak, running);
  }
  return peak;
}

/**
 * The most admissions in any one window, read off the wrapper's own record (sorted): a window opens at each admission and lasts `WINDOW_MS`.
 * The bound is only a bound if the record is in milliseconds, which the test checks against this host's clock.
 * @param starts the admission times, in milliseconds, sorted
 */
function mostStartsInWindow(starts: number[]): number {
  let most = 0;
  for (let startIndex = 0; startIndex < starts.length; startIndex++) {
    most = Math.max(most, startsInWindowFrom(starts, startIndex));
  }
  return most;
}

function startsInWindowFrom(starts: number[], startIndex: number): number {
  let inWindow = 0;
  for (let j = startIndex; j < starts.length && starts[j] - starts[startIndex] < WINDOW_MS; j++) inWindow++;
  return inWindow;
}

test("(b) 40 calls from three producers at once never exceed the in-flight bound nor the per-window bound", async () => {
  const { codes, events, admitted } = await pacedRun({ A11Y_GH_PACE_INFLIGHT: String(IN_FLIGHT), A11Y_GH_PACE_PER_MINUTE: String(PER_WINDOW), A11Y_GH_PACE_WINDOW_MS: String(WINDOW_MS) });
  assert.equal(codes.filter((code) => code === 0).length, CALLS, `all ${CALLS} calls ran, read ${JSON.stringify(codes)}`);
  assert.equal(events.filter((event) => event.startsWith("S")).length, CALLS);
  const peak = peakInFlight(events);
  assert.ok(peak <= IN_FLIGHT, `in flight never exceeded ${IN_FLIGHT}, read a peak of ${peak}`);
  assert.equal(peak, IN_FLIGHT, "the bound is reached, so the calls were paced and not merely sequential");
  assert.equal(admitted.length, CALLS, `the wrapper recorded every admission, read ${admitted.length}`);
  const stray = admitted.filter((ms) => Math.abs(currentPaceClockMs() - ms) > CLOCK_SLACK_MS);
  assert.deepEqual(stray, [], "every admission the wrapper recorded is in this host's clock, in milliseconds");
  const most = mostStartsInWindow(admitted);
  assert.ok(most <= PER_WINDOW, `admissions in one ${WINDOW_MS} ms window never exceeded ${PER_WINDOW}, read ${most}`);
});

/**
 * A `date` that answers a fixed moment, 2026-11-09T10:00:00.005Z (the 5 ms is the point: a leading zero), the way each kind of `date` prints it. `uutils` is
 * Ubuntu 26.04's own, as CI's `ubuntu-latest` has had since 2026-11-08: its `%3N` ignores the `3` and drops the nanoseconds' leading zeros. `bsd` has no `%N`
 * and prints the letter. Any other format is the real `date`.
 * @param kind which `date` to imitate: `gnu`, `uutils` or `bsd`
 */
function fixedDate(kind: "gnu" | "uutils" | "bsd"): string {
  const bin = temporaryDirectory("gh-pace-date-");
  const real = spawnSync("sh", ["-c", "command -v date"], { encoding: "utf8" }).stdout.trim();
  const answers = {
    gnu: { n: "1794218400005000000", ms: "1794218400005" },
    uutils: { n: "1794218400005000000", ms: "17942184005000000" },
    bsd: { n: "1794218400N", ms: "1794218400N" },
  }[kind];
  writeFileSync(join(bin, "date"), ["#!/bin/sh", `case "$1" in`, `  +%s%N) echo '${answers.n}' ;;`, `  +%s%3N) echo '${answers.ms}' ;;`, "  +%s) echo 1794218400 ;;", `  *) exec "${real}" "$@" ;;`, "esac", ""].join("\n"), { mode: 0o755 });
  return bin;
}

/** A directory with no `date` in it, to put first on PATH when the real `date` is the one under test. */
const realDateBin = () => temporaryDirectory("gh-pace-nodate-");

/**
 * The `starts` file after one call run under `date`, with the file as it was before the call (`seed`, lines of starts) and the pacing bound in `extra`. The call
 * is cut at 20 s: a wrapper that sleeps for the wrong reason is a failed call, not a hung test.
 * A record from another clock, or one written in nanoseconds, must not count against the bound: a 19-digit one never leaves the window and would hold the call.
 * @param dateBin the directory holding the `date` the wrapper finds first on PATH
 * @param options the seed, and the pacing variables
 * @param options.seed the starts the file holds before the call
 * @param options.extra the pacing variables the wrapper runs with, beyond the account's own
 */
function startsAfterOneCall(dateBin: string, { seed = "", extra = {} }: StartsAfterOptions = {}): string {
  const { root, cfg } = accountConfig("gh-pace-clock-");
  const stub = join(root, "gh-real");
  writeFileSync(stub, "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  mkdirSync(join(root, "pace", "account"), { recursive: true });
  if (seed !== "") writeFileSync(join(root, "pace", "account", "starts"), seed);
  const environment = { ...wrapperEnvironment(root, cfg, stub), PATH: `${dateBin}:${process.env.PATH ?? ""}`, ...extra };
  const run = spawnSync("sh", [WRAPPER, "issue", "view", "1"], { encoding: "utf8", env: environment, cwd: root, input: "", timeout: 20_000 });
  assert.equal(run.status, 0, `the call ran, read ${run.status}: ${run.stderr}`);
  return readFileSync(join(root, "pace", "account", "starts"), "utf8").trim();
}

for (const [name, kind, recorded] of [
  ["(b) a uutils `date`, whose `%3N` drops the leading zeros, still records the start in milliseconds (A11-424)", "uutils", "1794218400005"],
  ["(b) POSITIVE CONTROL: a GNU `date` records the same start", "gnu", "1794218400005"],
  ["(b) a `date` with no `%N` records the whole second, in milliseconds", "bsd", "1794218400000"],
] as const) {
  test(name, { skip: HAS_PROC_UPTIME }, () => {
    assert.equal(startsAfterOneCall(fixedDate(kind)), recorded);
  });
}

test("(b) starts from another clock or written in nanoseconds neither count against the bound nor hold the call", () => {
  const after = startsAfterOneCall(realDateBin(), { seed: "1794206379498096823\n179420637949809682\n", extra: { A11Y_GH_PACE_PER_MINUTE: "1", A11Y_GH_PACE_WINDOW_MS: String(WINDOW_MS) } });
  assert.match(after, /^\d+$/, `only this call's start is left in the file, read ${JSON.stringify(after)}`);
  assert.ok(Math.abs(currentPaceClockMs() - Number(after)) <= CLOCK_SLACK_MS, `the remaining start uses this host's clock, read ${after}`);
});

test("(b) POSITIVE CONTROL: the same calls with the bound lifted overlap beyond the in-flight bound", async () => {
  const { events } = await pacedRun({ A11Y_GH_PACE_INFLIGHT: "20", A11Y_GH_PACE_PER_MINUTE: "1000", A11Y_GH_PACE_WINDOW_MS: String(WINDOW_MS) });
  assert.ok(peakInFlight(events) > IN_FLIGHT, `unpaced, the producers overlap beyond ${IN_FLIGHT}, read a peak of ${peakInFlight(events)}`);
});

/**
 * A queued call as `plugins/github/wrapper/gh` writes it, filed `primary`: the kind its first refusal had when the pool was at zero.
 * @param directory the queue directory the call is written into
 */
function queuedCall(directory: string) {
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, "1000000-1.argv"), ["issue", "comment", "7", "--body", "x"].map((a) => `${a}\0`).join(""));
  writeFileSync(join(directory, "1000000-1.meta"), "queuedAt\t1000000\nresetAt\t1000600\nattempts\t0\nkind\tprimary\nresource\tgraphql\ncwd\t\nworkspace\t-\nsession\t-\n");
  return readQueue(directory)[0];
}

for (const [name, stderr, left, kind, reads] of [
  ["(d) a queued call refused AGAIN by an hourly limit with calls left is SECONDARY when the gate retries it", INSTALLATION_REFUSAL, 4560, "secondary", 1],
  ["(d) POSITIVE CONTROL: the same retry with the pool at zero stays PRIMARY", INSTALLATION_REFUSAL, 0, "primary", 1],
  ["(d) a secondary phrase on a retry is SECONDARY, and the pool is not read for it", SECONDARY_REFUSAL, 4560, "secondary", 0],
] as const) {
  test(name, () => {
    const directory = join(temporaryDirectoryForFile("gh-secondary-retry-"), QUEUE_DIR);
    queuedCall(directory);
    const asked: string[] = [];
    const outcomes = retryDue(directory, {
      nowMs: 1_000_600_000,
      run: () => ({ status: 1, stderr }),
      poolLeftOf: (_call, text) => { asked.push(text); return left; },
    });
    assert.equal(outcomes[0].event, "requeued", outcomes[0].detail);
    assert.equal(readQueue(directory)[0].kind, kind, "the requeued entry carries the kind the refusal has now");
    assert.equal(asked.length, reads, "the pool is read once for an hourly phrase, never for a secondary one");
  });
}

for (const [name, left, kind] of [
  ["(f) ghQueueTick's default reader: a queued call refused again on the tick is SECONDARY when the pool has calls left", 4560, "secondary"],
  ["(f) POSITIVE CONTROL: the same tick with the pool at zero stays PRIMARY", 0, "primary"],
] as const) {
  test(name, () => {
    const home = temporaryDirectory("gh-secondary-tick-");
    const directory = join(home, "workers", "gh", QUEUE_DIR);
    queuedCall(directory);
    const probes: string[] = [];
    const run = (_call: unknown, argv: string[]) => {
      if (argv.join(" ") !== corePoolProbe().join(" ")) return { status: 1, stderr: INSTALLATION_REFUSAL };
      probes.push(argv.join(" "));
      return { status: 0, stderr: "", stdout: probeOf(left) };
    };
    ghQueueTick({ home, nowMs: 1_000_600_000, run });
    assert.equal(readQueue(directory)[0].kind, kind, "the requeued entry carries the kind the tick's reading gives");
    assert.equal(probes.length, 1, "the pool is read once, as the account whose queue it is");
  });
}

function writeFakeGh({ bin, log, answer }: FakeGhPaths): void {
  mkdirSync(bin);
  writeFileSync(answer, probeOf(4560));
  writeFileSync(join(bin, "gh"), ["#!/bin/sh", `echo "$GH_CONFIG_DIR $*" >> "${log}"`, `cat "${answer}"`, ""].join("\n"), { mode: 0o755 });
}

function withPathPrefix(directory: string, run: RunStep): void {
  const restore = prependToPath(directory);
  try {
    run();
  } finally {
    restore();
  }
}

function prependToPath(directory: string): Restore {
  const savedPath = process.env.PATH;
  process.env.PATH = `${directory}:${savedPath}`;
  return () => {
    process.env.PATH = savedPath;
  };
}

/**
 * Waits for every chain, and runs `stop` once they have all settled, whether they succeed or fail.
 * @param pending the chains to wait for
 * @param stop what runs after they settle
 */
async function settleAll<T>(pending: Promise<T>[], stop: RunStep): Promise<T[]> {
  try {
    return await Promise.all(pending);
  } finally {
    stop();
  }
}

function assertPoolReadings({ reading, call, cfg, log, answer }: PoolReadingsInput): void {
  assert.equal(reading(call, INSTALLATION_REFUSAL), 4560, "the core pool's reading");
  assert.equal(readFileSync(log, "utf8").split("\n", 1)[0], `${cfg} api user -i`, "the core probe, as the account whose queue this is");
  assert.equal(reading(call, "GraphQL: API rate limit exceeded for user ID 1"), 4560, "a GraphQL refusal reads the GraphQL pool");
  assert.match(readFileSync(log, "utf8"), /api graphql/, "and sends the GraphQL probe");
  writeFileSync(answer, "");
  assert.equal(reading(call, INSTALLATION_REFUSAL), null, "no answer is no reading, never a zero");
}

test("(e) the gate's pool reader sends the wrapper's probe as the entry's account, and reads the pool it answers, or nothing", () => {
  const root = temporaryDirectory("gh-secondary-reader-");
  const bin = join(root, "bin");
  const log = join(root, "calls.log");
  const answer = join(root, "answer");
  writeFakeGh({ bin, log, answer });
  const config = join(root, "cfg");
  const call = queuedCall(join(config, QUEUE_DIR));
  const reading = poolLeftOfQueued(spawnQueued);
  withPathPrefix(bin, () => assertPoolReadings({ reading, call, cfg: config, log, answer }));
});

function withRowlessCodeHost(run: RunStep): void {
  try {
    substituteCodeHost({ ...createFakeCodeHost(), rows: undefined });
    run();
  } finally {
    forgetActivation();
  }
}

function assertNoReadingWithoutHost({ reading, call, asked }: NoReadingInput): void {
  assert.equal(reading(call, INSTALLATION_REFUSAL), null, "the host asked has no rows, so there is no core probe to send: no reading, not a throw");
  assert.equal(reading(call, "GraphQL: API rate limit exceeded for user ID 1"), null, "nor a GraphQL probe: it is the code host's too, and a GraphQL refusal gets no reading, not a throw");
  assert.deepEqual(asked, [], "and nothing was sent");
}

test("(g) A11-160: both pools' probes are the code host's, so a code host that cannot be loaded gives no reading for either, and nothing is sent", () => {
  const call = queuedCall(join(temporaryDirectory("gh-secondary-no-host-"), QUEUE_DIR));
  const asked: string[][] = [];
  const reading = poolLeftOfQueued((_call, argv) => {
    asked.push(argv);
    return { status: 0, stderr: "", stdout: probeOf(4560) };
  });
  withRowlessCodeHost(() => assertNoReadingWithoutHost({ reading, call, asked }));
  assert.equal(reading(call, "GraphQL: API rate limit exceeded for user ID 1"), 4560, "CONTROL: with the code host back, the same refusal reads the GraphQL pool");
});
