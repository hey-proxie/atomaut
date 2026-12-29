// @ts-check
/**
 * `atomaut prune-compile-cache [--timer | --allow-clearing | --hold-clearing]`: keeps Node's shared compile cache within a limit (HEY-320). It only lists unless it is started with `--timer`.
 * @module
 */
import { writeSync } from "node:fs";
import { homedir } from "node:os";

import { present } from "../lib/present.ts";
import { cacheRootOf } from "./cache-root.ts";
import type { CommandDependencies, Run } from "./command.types.ts";
import { doesRecordReads, readMountInfo, resolved } from "./mounts.ts";
import { nodesInUse } from "./nodes-in-use.ts";
import { Pace } from "./pace.ts";
import type { SetAsideFolder, SweepOptions } from "./pass.types.ts";
import { reportLines } from "./report.ts";
import { allowClearing, holdClearing, isClearingAllowed, readStatus, statusPath, writeStatus } from "./status.ts";
import type { CompileCacheStatus, TimerPass } from "./status.types.ts";
import { sweep } from "./sweep.ts";
import type { Tally } from "./tally.ts";

/** How long a run of the timer may take, waiting included: long, so that a calm disk is used, and bounded, so that a run on a host that is never calm ends and reports (HEY-509). */
export const TIMER_RUN_MS = (5 * 60 + 50) * 60 * 1000;
/** How long the timer stays away after a pass that was complete, or removed nothing. */
export const TIMER_REST_MS = 24 * 60 * 60 * 1000;

const RESTING_LINE = "the last pass was less than 24 hours ago: nothing to do yet";

/**
 * What the flags in `argv` ask for, over `deps`; the lines to print.
 * @param argv the command-line arguments
 * @param dependencies the seams the run is made over
 */
export function runCommand(argv: readonly string[], dependencies: CommandDependencies = {}): string[] {
  const { env: environment = process.env, home = homedir() } = dependencies;
  if (argv.includes("--hold-clearing")) {
    holdClearing(environment, home);
    return ["the pile waits again: no run removes it on this host"];
  }
  if (argv.includes("--allow-clearing")) {
    allowClearing(environment, home);
    return ["the timer may now clear the pile on this host; `--hold-clearing` takes that back"];
  }
  return prune(argv.includes("--timer") ? "pass" : "listing", dependencies);
}

/**
 * One run over `deps`: a pass of the limit, or a listing, as `mode` says. The first run's time is kept before anything is removed: a run that is killed must not date the pile again from a later start.
 * @param mode a pass of the limit, or a listing
 * @param dependencies the seams the run is made over
 */
function prune(mode: SweepOptions["mode"], dependencies: CommandDependencies): string[] {
  const { env: environment = process.env, home = homedir(), now = Date.now } = dependencies;
  const previous = readStatus(statusPath(environment, home));
  const startedAt = now();
  if (mode === "pass" && isResting(previous, startedAt)) return [RESTING_LINE];
  const run = newRun({ deps: dependencies, env: environment, home, mode, startedAt }, previous);
  const options = optionsOf(run);
  const tally = sweep(options);
  keep(run, tally, options.pace);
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

/** Writes `line` at once to `descriptor`, the standard output the journal reads: the program is synchronous, so a stream would hold the line until the run ends. */
export const writeJournalLine = (line: string, descriptor = 1): void => void writeSync(descriptor, `${line}\n`);

/** The sweep `run` asks for. */
function optionsOf(run: Run): SweepOptions {
  const { deps, env, home, mode } = run;
  const root = cacheRootOf(env, home);
  const pace = new Pace(deps, mode === "pass" ? TIMER_RUN_MS : Infinity);
  const say = deps.say ?? writeJournalLine;
  const asked = { root, mode, pace, say, listBatch: deps.listBatch, openDir: deps.openDir, indexBytes: deps.indexBytes, now: run.startedAt, pileBefore: Date.parse(run.firstRunAt) };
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
  const readsRecorded = doesRecordReads((deps.mountInfo ?? readMountInfo)(), resolved(root));
  return { uid: present(deps.uid ?? process.getuid?.(), "the id of the user the program runs as"), nodes, readsRecorded };
}

/** Replaces the status with what `run`, paced by `pace`, found in its `tally`. A listing is no pass of the limit, so it keeps the last one's. */
function keep(run: Run, tally: Tally, pace: Pace): void {
  const path = statusPath(run.env, run.home);
  const endedAt = new Date((run.deps.now ?? Date.now)()).toISOString();
  const [removed, left, waiting] = [tally.figure("removed"), tally.figure("left"), tally.figure("waiting")];
  const complete = tally.complete();
  const lastTimerPass = timerPassOf(run, { endedAt, complete, removed: removed.entries }, pace);
  const times = { firstRunAt: run.firstRunAt, startedAt: new Date(run.startedAt).toISOString(), endedAt };
  const lastSetAside = readStatus(path)?.lastSetAside;
  writeStatus(path, { ...times, complete, removed, left, waiting, bytesEstimated: tally.bytesEstimated(), lastTimerPass, lastSetAside });
}

/** The pass the next start of the timer waits on, after `run`, paced by `pace`, made `pass`: none when the permission arrived while it ran, or its time ran out as it waited for the disk, so the next one goes at once. */
function timerPassOf(run: Run, pass: TimerPass, pace: Pace): TimerPass | undefined {
  if (run.mode === "listing") return readStatus(statusPath(run.env, run.home))?.lastTimerPass;
  const goesAtOnce = pace.ranOutWaiting() || (!run.allowedAtStart && isClearingAllowed(run.env, run.home));
  return goesAtOnce ? undefined : pass;
}
