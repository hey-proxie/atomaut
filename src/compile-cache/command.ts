#!/usr/bin/env node
// @ts-check
/**
 * `atomaut prune-compile-cache [--timer | --allow-clearing | --hold-clearing]`: keeps Node's shared compile cache within a limit (HEY-320). It only lists unless it is started with `--timer`.
 * @module
 */
import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { pathToFileURL } from "node:url";
import { refuseUnknownFlags } from "../lib/cli-flags.ts";
import type { Env } from "../install/paths.types.ts";
import { cacheRootOf } from "./cache-root.ts";
import { readMountInfo, recordsReads, resolved } from "./mounts.ts";
import { nodesInUse, type NodesInUse } from "./nodes-in-use.ts";
import { Pace, type PaceSeams } from "./pace.ts";
import { type EntryStream, type SetAsideFolder, type SweepOptions } from "./pass.ts";
import { reportLines } from "./report.ts";
import { allowClearing, holdClearing, isClearingAllowed, readStatus, statusPath, writeStatus, type CompileCacheStatus, type TimerPass } from "./status.ts";
import { sweep } from "./sweep.ts";
import { type Tally } from "./tally.ts";

/** How long a run of the timer may take, waiting included. The next one starts from the front, which has shrunk. */
export const TIMER_RUN_MS = 40 * 60 * 1000;
/** How long the timer stays away after a pass that was complete, or removed nothing. */
export const TIMER_REST_MS = 24 * 60 * 60 * 1000;

const RESTING_LINE = "the last pass was less than 24 hours ago: nothing to do yet";

export type CommandDeps = PaceSeams & Readonly<{
  env?: Env;
  home?: string;
  uid?: number;
  nodes?: () => NodesInUse;
  mountInfo?: () => string | null;
  openDir?: (path: string) => EntryStream;
  indexBytes?: (path: string) => number;
}>;

type Run = Readonly<{ deps: CommandDeps; env: Env; home: string; mode: SweepOptions["mode"]; startedAt: number; firstRunAt: string; allowedAtStart: boolean }>;

/** What the flags in `argv` ask for, over `deps`; the lines to print. */
export function runCommand(argv: readonly string[], deps: CommandDeps = {}): string[] {
  const { env = process.env, home = homedir() } = deps;
  if (argv.includes("--hold-clearing")) {
    holdClearing(env, home);
    return ["the pile waits again: no run removes it on this host"];
  }
  if (argv.includes("--allow-clearing")) {
    allowClearing(env, home);
    return ["the timer may now clear the pile on this host; `--hold-clearing` takes that back"];
  }
  return prune(argv.includes("--timer") ? "pass" : "listing", deps);
}

/** One run over `deps`: a pass of the limit, or a listing, as `mode` says. The first run's time is kept before anything is removed: a run that is killed must not date the pile again from a later start. */
function prune(mode: SweepOptions["mode"], deps: CommandDeps): string[] {
  const { env = process.env, home = homedir(), now = Date.now } = deps;
  const previous = readStatus(statusPath(env, home));
  const startedAt = now();
  if (mode === "pass" && isResting(previous, startedAt)) return [RESTING_LINE];
  const run = newRun({ deps, env, home, mode, startedAt }, previous);
  const options = optionsOf(run);
  const tally = sweep(options);
  keep(run, tally);
  return reportLines(tally, options);
}

/** The run `asked` for, which keeps the first run's time when `previous` holds none. */
function newRun(asked: Omit<Run, "firstRunAt" | "allowedAtStart">, previous: CompileCacheStatus | null): Run {
  const firstRunAt = previous?.firstRunAt ?? new Date(asked.startedAt).toISOString();
  if (previous === null) writeStatus(statusPath(asked.env, asked.home), { firstRunAt });
  return { ...asked, firstRunAt, allowedAtStart: isClearingAllowed(asked.env, asked.home) };
}

/** Whether a start of the timer at `now` has nothing to do yet, by its last pass in `status`. PURE. */
export function isResting(status: CompileCacheStatus | null, now: number): boolean {
  const last = status?.lastTimerPass;
  return last !== undefined && (last.complete || last.removed === 0) && now - Date.parse(last.endedAt) < TIMER_REST_MS;
}

/** The sweep `run` asks for. */
function optionsOf(run: Run): SweepOptions {
  const { deps, env, home, mode } = run;
  const root = cacheRootOf(env, home);
  const pace = new Pace(deps, mode === "pass" ? TIMER_RUN_MS : Number.POSITIVE_INFINITY);
  const asked = { root, mode, pace, openDir: deps.openDir, indexBytes: deps.indexBytes, now: run.startedAt, pileBefore: Date.parse(run.firstRunAt) };
  const recordSetAside = (aside: SetAsideFolder) => keepSetAside(run, aside);
  return { ...asked, ...hostOf(run, root), mayClearPile: () => isClearingAllowed(env, home), recordSetAside };
}

/** Writes into the status that `run` has just set `aside` a folder: at once, because the emptying that follows can outlast the run. */
function keepSetAside(run: Run, aside: SetAsideFolder): void {
  const path = statusPath(run.env, run.home);
  const at = new Date((run.deps.now ?? Date.now)()).toISOString();
  writeStatus(path, { ...(readStatus(path) ?? { firstRunAt: run.firstRunAt }), lastSetAside: { ...aside, at } });
}

/** What `run` reads of the host about the cache at `root`: whose folders, which Nodes, and whether reads are recorded. */
function hostOf(run: Run, root: string): Pick<SweepOptions, "uid" | "nodes" | "readsRecorded"> {
  const { deps, env, home } = run;
  const nodes = deps.nodes ?? (() => nodesInUse({ home, pathEnv: env.PATH ?? "" }));
  const readsRecorded = recordsReads((deps.mountInfo ?? readMountInfo)(), resolved(root));
  return { uid: deps.uid ?? process.getuid!(), nodes: nodes(), readsRecorded };
}

/** Replaces the status with what `run` found in its `tally`. A listing is no pass of the limit, so it keeps the last one's. */
function keep(run: Run, tally: Tally): void {
  const path = statusPath(run.env, run.home);
  const endedAt = new Date((run.deps.now ?? Date.now)()).toISOString();
  const [removed, left, waiting] = [tally.figure("removed"), tally.figure("left"), tally.figure("waiting")];
  const complete = tally.complete();
  const lastTimerPass = timerPassOf(run, { endedAt, complete, removed: removed.entries });
  const times = { firstRunAt: run.firstRunAt, startedAt: new Date(run.startedAt).toISOString(), endedAt };
  const lastSetAside = readStatus(path)?.lastSetAside;
  writeStatus(path, { ...times, complete, removed, left, waiting, bytesEstimated: tally.bytesEstimated(), lastTimerPass, lastSetAside });
}

/** The pass the next start of the timer waits on, after `run` made `pass`: none when the permission arrived while it ran, so the next one goes at once. */
function timerPassOf(run: Run, pass: TimerPass): TimerPass | undefined {
  if (run.mode === "listing") return readStatus(statusPath(run.env, run.home))?.lastTimerPass;
  return !run.allowedAtStart && isClearingAllowed(run.env, run.home) ? undefined : pass;
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) {
  refuseUnknownFlags(["--timer", "--allow-clearing", "--hold-clearing"], { entry: import.meta.url, command: "atomaut prune-compile-cache" });
  process.stdout.write(`${runCommand(process.argv.slice(2)).join("\n")}\n`);
}
