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
 *   (d) to (g) start nothing and are in `gh-secondary-burst.test.ts`; the control of (b) is in `gh-secondary-burst-unpaced.e2e.test.ts`, since one file may start at most 50 programs.
 *   (e) the retry's reader (`poolLeftOfQueued`, run through `spawnQueued`) sends the wrapper's probe as the entry's own account, and reads the pool it answers, or nothing;
 *   (f) the gate's own tick (`ghQueueTick`) takes that reader by default: a queued call refused again on the tick is secondary with calls left, primary at zero.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { QUEUE_DIR, readQueue, refusalKind } from "../../gh-ledger/retry-queue.ts";
import { poolProbeAnswer as probeOf } from "../row-state/rows-by-label-fixtures.ts";
import { CALLS, CLOCK_SLACK_MS, HAS_PROC_UPTIME, IN_FLIGHT, PER_WINDOW, WINDOW_MS, WRAPPER, accountConfig, currentPaceClockMs, pacedRun, peakInFlight, wrapperEnvironment } from "./gh-secondary-burst.test.support.ts";
import type { RefusingHostInput, StartsAfterOptions } from "./gh-secondary-burst.types.ts";

const INSTALLATION_REFUSAL = "gh: API rate limit exceeded for installation ID 170075049";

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
