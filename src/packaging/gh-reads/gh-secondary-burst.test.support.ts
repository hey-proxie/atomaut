/**
 * Test support: the real wrapper (`plugins/github/wrapper/gh`), rendered into a temporary directory, the environment each run of it has, and the pacing run of `gh-secondary-burst.e2e.test.ts` and `gh-secondary-burst-unpaced.e2e.test.ts`.
 */
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { temporaryDirectory, temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import type { OneCall, RunStep } from "./gh-secondary-burst.types.ts";

const WRAPPER_TEXT = readFileSync(fileURLToPath(new URL("../../../plugins/github/wrapper/gh", import.meta.url)), "utf8");
export const WRAPPER = (() => {
  const rendered = join(temporaryDirectoryForFile("gh-secondary-1518-"), "gh");
  writeFileSync(rendered, WRAPPER_TEXT.replaceAll(/@@([A-Za-z0-9]+)@@/g, "/nonexistent/$1"), { mode: 0o755 });
  return rendered;
})();

export const CALLS = 40;
export const WINDOW_MS = 1000;
export const PER_WINDOW = 4;
export const IN_FLIGHT = 2;
/** How far a recorded admission may sit from this test's own clock and still be the same clock, in milliseconds. */
export const CLOCK_SLACK_MS = 10 * 60 * 1000;
export const HAS_PROC_UPTIME = (() => {
  try {
    readFileSync("/proc/uptime", "utf8");
    return true;
  } catch {
    return false;
  }
})();

export function currentPaceClockMs(): number {
  if (!HAS_PROC_UPTIME) return Date.now();
  return Math.round(Number(readFileSync("/proc/uptime", "utf8").split(/\s+/, 1)[0]) * 1000);
}

/**
 * One pacing run: three chains of calls, each chain one producer's calls in turn, all started at once. Returns the stub's log in order (S when a
 * call starts, E when it ends) and the admissions the wrapper recorded, in its own clock.
 * @param environment the variables the wrapper runs with, beyond the account's own
 */
export async function pacedRun(environment: Record<string, string>) {
  const { root, cfg } = accountConfig("gh-pace-1518-");
  const log = join(root, "log");
  const base = { ...wrapperEnvironment(root, cfg, loggingStub(root, log)), ...environment };
  const admissions = watchedAdmissions(join(root, "pace", "account", "starts"));
  const chains = [14, 13, 13].map((share) => oneProducer(share, () => oneCall(base, root)));
  const answers = await settleAll(chains, admissions.stop);
  const events = readFileSync(log, "utf8").split("\n").filter((line) => line !== "");
  return { codes: answers.flat(), events, admitted: admissions.times() };
}

/**
 * A scratch root holding a config directory whose hosts file names the account, as an account's own config does.
 * @param prefix the start of the scratch directory's name
 */
export function accountConfig(prefix: string) {
  const root = temporaryDirectory(prefix);
  const config = join(root, "cfg");
  mkdirSync(config);
  writeFileSync(join(config, "hosts.yml"), "github.com:\n    user: a11ign-ai-workers\n    oauth_token: not-a-token\n");
  return { root, cfg: config };
}

/**
 * The environment every run of the wrapper here has: the account's own config, no read cache, and its ledger and pacing directory under `root`.
 * @param root the scratch directory the ledger and the pacing directory are under
 * @param config the account's config directory
 * @param stub the stub `gh-real` the wrapper calls
 */
export function wrapperEnvironment(root: string, config: string, stub: string): Record<string, string> {
  return { PATH: process.env.PATH ?? "", A11Y_GH_REAL: stub, GH_CONFIG_DIR: config, HERDR_WORKSPACE_ID: "w9", A11Y_GH_READ_CACHE: "off", A11Y_GH_LEDGER: join(config, "gh-calls.tsv"), A11Y_GH_PACE_DIR: join(root, "pace") };
}

/**
 * A stub `gh-real` that logs its start and, a fifth of a second later, its end.
 * @param root the directory the stub is written in
 * @param log where it records S and E
 */
function loggingStub(root: string, log: string): string {
  const stub = join(root, "gh-real");
  writeFileSync(stub, ["#!/bin/sh", String.raw`printf 'S\n' >> "${log}"`, "sleep 0.2", String.raw`printf 'E\n' >> "${log}"`, ""].join("\n"), { mode: 0o755 });
  return stub;
}

/**
 * Reads the wrapper's `starts` file every 5 ms. The wrapper rewrites it at every admission, pruned to the window it bounds, so a read every 5 ms sees every admission, and the most copies of one millisecond in a snapshot is how many were admitted then.
 * @param starts the wrapper's `starts` file
 */
function watchedAdmissions(starts: string) {
  const admitted = new Map<number, number>();
  const poll = setInterval(() => noteAdmissions(admitted, admissionLinesOf(starts)), 5);
  const times = () => [...admitted].flatMap(([ms, copies]) => Array.from({ length: copies }, () => ms)).toSorted((a, b) => a - b);
  return { stop: () => clearInterval(poll), times };
}

function noteAdmissions(admitted: Map<number, number>, lines: string[]): void {
  const here = new Map<number, number>();
  for (const line of lines) here.set(Number(line), (here.get(Number(line)) ?? 0) + 1);
  for (const [ms, copies] of here) admitted.set(ms, Math.max(admitted.get(ms) ?? 0, copies));
}

function admissionLinesOf(starts: string): string[] {
  try {
    return readFileSync(starts, "utf8").split("\n").filter((line) => line !== "");
  } catch {
    return [];
  }
}

/**
 * One producer's calls, each made when the one before has ended.
 * @param share how many calls it makes
 * @param call one call
 */
async function oneProducer(share: number, call: OneCall): Promise<(number | null)[]> {
  const codes: (number | null)[] = [];
  for (let i = 0; i < share; i++) codes.push(await call());
  return codes;
}

/**
 * One `issue view` through the wrapper, resolved with its exit code.
 * @param environment the variables the wrapper runs with
 * @param cwd the directory it runs in
 */
function oneCall(environment: Record<string, string>, cwd: string): Promise<number | null> {
  return new Promise((resolve) => {
    const child = spawn("sh", [WRAPPER, "issue", "view", "1"], { env: environment, cwd, stdio: ["ignore", "ignore", "ignore"] });
    child.on("close", (code) => resolve(code));
  });
}

/**
 * The most calls in flight at once, read off the stub's log in the order it was written.
 * @param events the stub's log lines, S for a start and E for an end
 */
export function peakInFlight(events: string[]): number {
  let running = 0;
  let peak = 0;
  for (const event of events) {
    running += event.startsWith("S") ? 1 : -1;
    peak = Math.max(peak, running);
  }
  return peak;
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
