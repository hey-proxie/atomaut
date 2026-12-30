/**
 * The first install of the throwaway instance: the dependency install's stand-in, the version, the herdr stub, the host file and the live run.
 */

import type { ChildProcess } from "node:child_process";
import { spawn } from "node:child_process";
import { chmodSync,cpSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { buildVersion } from "../../src/install/tool-copy/tool-install.ts";
import type { Exec } from "../../src/install/tool-copy/tool-install.types.ts";
import { swapCurrent } from "../../src/install/tool-copy/tool-install/current-version.ts";
import { didSeedMirror, fetchMirror, mirrorGit } from "../../src/install/tool-copy/tool-install/git-mirror.ts";
import { captureHost } from "../../src/ticket-mode/ui-server/capture.ts";
import type { Layout } from "../board-update-check-run.ts";
import type { ServicePorts } from "../board-update-check-run.types.ts";
import type { CwdOptions } from "./first-install.types.ts";
import { CHECKOUT } from "./remote.ts";
import { BUILD_MS,sleepSync } from "./waits.ts";

export const BOARD_KEY = "0123456789abcdef".repeat(3);

/**
 * The dependency install, as a stand-in: it takes a while (the build holds `update.lock` and `<name>.partial` meanwhile), links this checkout's `node_modules`, and gives the release its UI build.
 * @param _file the program, which is not used
 * @param _arguments its arguments, which are not used
 * @param options the spawn options, whose `cwd` is the release's folder
 */
export const install: Exec = (_file, _arguments, options) => {
  const folder = (options as CwdOptions).cwd;
  sleepSync(BUILD_MS);
  symlinkSync(join(CHECKOUT, "node_modules"), join(folder, "node_modules"), "dir");
  cpSync(join(CHECKOUT, "ui", "dist"), join(folder, "ui-build"), { recursive: true });
};

export const OFFLINE = { releases: () => null, exec: () => { throw new Error("no network in this check"); } };

/**
 * The first install, as `update` makes one: the mirror, `versions/v0.273.0`, `current`, a herdr stub, the host file, and a queue holding one live run whose worker is a real process. Returns that process.
 * @param layout the run's layout
 * @param ports the two ports the services listen on
 * @param ports.port the board's port
 * @param ports.uiPort the port of the board's page
 */
export function installFirst(layout: Layout, ports: ServicePorts): ChildProcess {
  installFirstVersion(layout);
  writeHerdr(layout);
  writeHostFiles(layout, ports);
  const pane = spawn("sleep", ["3600"], { stdio: "ignore" });
  writeFileSync(layout.panePid, String(pane.pid));
  const run = { ticket: { key: "T-1", title: "A worker at work, held by herdr", url: "" }, repos: [], model: "opus", effort: "high", planned: true, queuedAt: Date.now() - 60_000, phase: "running", startedAt: Date.now() - 30_000, workspace: "w1", pane: "w1:p1", toolVersion: "v0.273.0", toolRoot: join(layout.tool, "versions", "v0.273.0") };
  writeFileSync(layout.queuePath, JSON.stringify({ paused: true, max: 3, entries: [run] }));
  return pane;
}

function installFirstVersion(layout: Layout): void {
  const git = mirrorGit(layout.tool);
  didSeedMirror(layout.tool, layout.remote);
  fetchMirror(git, "release");
  const built = buildVersion({ tool: layout.tool, name: "v0.273.0", ref: "refs/tags/v0.273.0", exec: install, pnpm: (arguments_) => ({ command: "pnpm", args: arguments_ }), ui: OFFLINE });
  if (built.state === "failed") throw new Error(built.reason);
  swapCurrent(layout.tool, "v0.273.0");
}

function writeHostFiles(layout: Layout, { port, uiPort }: ServicePorts): void {
  mkdirSync(join(layout.state, "tickets"), { recursive: true });
  writeFileSync(join(layout.directory, "linear-key"), "placeholder\n", { mode: 0o600 });
  writeFileSync(join(layout.state, "tickets", "board.key"), `${BOARD_KEY}\n`, { mode: 0o600 });
  const host = captureHost({ checkout: join(layout.tool, "current"), stateDir: layout.state, binDir: join(layout.directory, "bin"), port, uiPort, keyPath: join(layout.directory, "linear-key") });
  writeFileSync(layout.hostPath, JSON.stringify(host), { mode: 0o600 });
}

/**
 * The herdr the services use: it lists the run's workspace for as long as the worker's process (`pane.pid`) is alive, and starts and stops nothing.
 * herdr is a service of its own that an update never restarts, so a live run stays listed.
 * @param layout the run's layout
 */
function writeHerdr(layout: Layout): void {
  mkdirSync(layout.stub, { recursive: true });
  const listing = JSON.stringify({ result: { workspaces: [{ label: "t-t-1", workspace_id: "w1", agent_status: "working" }] } });
  writeFileSync(join(layout.stub, "herdr"), [
    "#!/bin/sh",
    `case "$*" in *"workspace list"*) if kill -0 "$(cat ${layout.panePid} 2>/dev/null)" 2>/dev/null; then echo '${listing}'; else echo '{"result":{"workspaces":[]}}'; fi ;; esac`,
    "exit 0", "",
  ].join("\n"));
  chmodSync(join(layout.stub, "herdr"), 0o755);
}
