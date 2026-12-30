/**
 * `update()` run as the command runs it, with the throwaway instance's seams, in a child of the check.
 */

import { spawn } from "node:child_process";
import { readlinkSync,writeFileSync } from "node:fs";
import { basename,join } from "node:path";

import { buildVersion } from "../../src/install/tool-copy/tool-install.ts";
import { swapCurrent } from "../../src/install/tool-copy/tool-install/current-version.ts";
import { fetchMirror, mirrorGit } from "../../src/install/tool-copy/tool-install/git-mirror.ts";
import { withUpdateLock } from "../../src/install/tool-copy/tool-install/update-lock.ts";
import type { UpdateDependencies } from "../../src/install/update.ts";
import { didUpdate } from "../../src/install/update.ts";
import { clearDrain,drainPath, readDrain, writeDrain } from "../../src/install/update/update-drain.ts";
import type { RestartHook } from "./apply-update.types.ts";
import type { Layout } from "./board-update-check-run.ts";
import { liveRuns, startServices,stopServices } from "./board-update-check-run.ts";
import { install, OFFLINE } from "./first-install.ts";
import { CHECKOUT } from "./remote.ts";
import { sleepSync } from "./waits.ts";

/**
 * `update()` as the command runs it: under the update lock, with the real build, swap and drain, and the services restarted by stopping both, holding them down, and starting both on `current`.
 * @param layout the run's layout
 * @param downMs how long the services stay down, in ms
 */
export function applyUpdate(layout: Layout, downMs: number): void {
  const said: string[] = [];
  const dependencies = updateDependenciesOf(layout, downMs, said);
  try {
    const moved = withUpdateLock(layout.tool, () => didUpdate({ version: undefined, channel: "release" }, dependencies));
    said.push(`moved: ${moved}`);
  } finally {
    writeFileSync(layout.log, `${said.join("\n")}\n`, { flag: "a" });
  }
}

function updateDependenciesOf(layout: Layout, downMs: number, said: string[]): UpdateDependencies {
  const environment = { ATOMAUT_HOME: layout.org } as NodeJS.ProcessEnv;
  const git = mirrorGit(layout.tool);
  const drainFile = drainPath(environment, join(layout.directory, "home"));
  return {
    ...releaseSeams(layout, git),
    ...restartSeams(layout, downMs, said),
    ...drainSeams(drainFile),
    ...checkSeams(),
    out: { log: (line: string) => { said.push(line); }, error: (line: string) => { said.push(`error: ${line}`); } },
  };
}

function releaseSeams(layout: Layout, git: ReturnType<typeof mirrorGit>): Pick<UpdateDependencies, "root" | "git" | "fetch" | "build" | "completeUi" | "swap" | "current"> {
  return {
    root: join(layout.tool, "versions", "v0.273.0"), git,
    fetch: (channel) => fetchMirror(git, channel),
    build: (name, ref) => buildVersion({ tool: layout.tool, name, ref, exec: install, pnpm: (arguments_) => ({ command: "pnpm", args: arguments_ }), ui: OFFLINE }),
    completeUi: (name) => ({ state: "present", folder: join(layout.tool, "versions", name) }),
    swap: (name) => swapCurrent(layout.tool, name),
    current: () => { try { return readlinkName(join(layout.tool, "current")); } catch { return null; } },
  };
}

function restartSeams(layout: Layout, downMs: number, said: string[]): Pick<UpdateDependencies, "pinned" | "state" | "restartsItself" | "restart" | "liveRuns" | "inUse" | "prune" | "migrate"> {
  return {
    pinned: () => undefined,
    state: () => "running",
    restartsItself: () => false,
    restart: restartOnce(layout, downMs, said),
    liveRuns: () => liveRuns(layout),
    inUse: () => [join(layout.tool, "versions", "v0.273.0")],
    prune: () => [],
    migrate: () => [],
  };
}

function restartOnce(layout: Layout, downMs: number, said: string[]): RestartHook {
  let isRestarted = false;
  return (name) => {
    said.push(`restart ${name}`);
    if (isRestarted) return;
    isRestarted = true;
    stopServices(layout);
    sleepSync(downMs);
    startServices(layout);
  };
}

function drainSeams(drainFile: string): Pick<UpdateDependencies, "drain" | "released" | "startingRuns" | "pause" | "maxDeferHours" | "now" | "status"> {
  return {
    drain: { read: () => readDrain(drainFile), write: (record) => writeDrain(drainFile, record), clear: () => clearDrain(drainFile) },
    released: () => "attached", startingRuns: () => 0, pause: sleepSync,
    maxDeferHours: 2, now: () => Date.now(), status: { write: () => undefined },
  };
}

function checkSeams(): Pick<UpdateDependencies, "upkeep" | "conventions" | "hostInstall" | "hostCheckHistory" | "herdr" | "watchdog" | "runsSlice" | "listener" | "restarts" | "repair"> {
  return {
    upkeep: () => [], conventions: () => ({ said: [], failed: [] }), hostInstall: () => ({ said: [], failed: [] }), hostCheckHistory: () => ({ said: [], failed: [] }), herdr: () => ({ said: [], failed: [], newFailures: 0 }),
    watchdog: () => ({ said: [], failed: [] }), runsSlice: () => ({ said: [], failed: [] }), listener: () => ({ said: [], failed: [] }), restarts: () => ({ said: [], failed: [] }), repair: { diagnose: async () => [], runsLive: () => false },
  };
}

const readlinkName = (link: string): string => basename(readlinkSync(link));

const SCRIPT = join(CHECKOUT, "scripts", "board-update-check", "board-update-check.ts");

/**
 * Runs `applyUpdate` in a child of this script, so the browser is driven while the update builds and the services are down. Resolves with the child's exit code.
 * @param layout the run's layout
 * @param downMs how long the services stay down, in ms
 */
export function updateInChild(layout: Layout, downMs: number): Promise<number> {
  const child = spawn(process.execPath, [SCRIPT, "--update", layout.directory, String(downMs)], { env: process.env, stdio: "inherit" });
  return new Promise((done) => { child.once("exit", (code) => done(code === null ? 1 : code)); });
}
