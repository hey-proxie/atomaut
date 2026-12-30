/**
 * The host's real seams of the tool-update command: how the three installed versions are read, what each tool should reach, the daemon's settings, the moves, the reverts and the scratch smoke start.
 * Each external call is behind an argument, so a test drives them against a scratch home.
 */
import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";

import { readAgents } from "../agents/herdr-agents.ts";
import type { HostPaths, HostSeamsOptions, SeamContext } from "./host-seams.types.ts";
import { codexCaller } from "./host-seams/codex-caller.ts";
import { daemonPinReading, pinDaemonOff } from "./host-seams/daemon-settings.ts";
import { readInstalledVersions } from "./host-seams/installed-versions.ts";
import { smokeScratchPane } from "./host-seams/smoke-pane.ts";
import { readTargets } from "./host-seams/targets.ts";
import { moveTool, revertTool } from "./host-seams/tool-moves.ts";
import type { HerdrRunner, SmokeKind, SmokeRaw, Tool, Versions } from "./index.types.ts";

const run = (program: string, commandArguments: string[], timeout = 60_000): string => execFileSync(program, commandArguments, { encoding: "utf8", timeout, stdio: ["ignore", "pipe", "pipe"] });

/**
 * The host's real seams, for `home`. Exported with every external call behind an argument so a test can drive each one against a scratch home.
 * Claude's target is the package registry's latest, read with `curl`, because this tool spawns no npm (`no-npm-spawn.test.ts`).
 * @param io the host's seams and the places they read, all optional
 * @param io.home the home directory the seams read, the host's by default
 * @param io.runProgram runs a program and returns its output, the real one by default
 * @param io.herdr runs `herdr` with its arguments and returns its output
 */
export function hostSeams({ home = homedir(), runProgram = run, herdr = (commandArguments) => run("herdr", commandArguments, 120_000) }: HostSeamsOptions = {}) {
  return seamsOf({ paths: hostPaths(home), codex: codexCaller(home, runProgram), runProgram }, herdr);
}

/**
 * The seams the command calls, over the host's paths and runners.
 * @param context the seam paths and runners
 * @param herdr runs `herdr` with its arguments and returns its output
 */
function seamsOf(context: SeamContext, herdr: HerdrRunner) {
  return {
    installed: (): Versions => readInstalledVersions(context.codex, context.runProgram),
    targets: (claudePin?: string): Partial<Record<Tool, string>> => readTargets(context, claudePin),
    working: (): string[] | null => workingSeats(herdr),
    pinDaemonReading: (): string => daemonPinReading(context.paths.daemonState),
    pinDaemon: (): string => pinDaemonOff(context.paths.daemonState),
    move: (tool: Tool, to: string): void => moveTool(context, tool, to),
    revert: (tool: Tool, to: string): void => revertTool(context, tool, to),
    smoke: (kind: SmokeKind, startArguments: string[]): SmokeRaw => smokeScratchPane(herdr, kind, startArguments),
  };
}

/**
 * The paths under `home` that the seams read: Codex's standalone install and daemon packages, the daemon's state, and Claude Code's link and versions.
 * @param home the home directory the paths are under
 */
function hostPaths(home: string): HostPaths {
  return {
    standalone: join(home, ".codex", "packages", "standalone"),
    daemonPackages: join(home, ".codex", "packages", "app-server-daemon"),
    daemonState: join(home, ".codex", "app-server-daemon"),
    claudeLink: join(home, ".local", "bin", "claude"),
    claudeVersions: join(home, ".local", "share", "claude", "versions"),
  };
}

/**
 * The labels of the seats that are mid-turn in herdr's listing, or `null` when the listing could not be read.
 * @param herdr runs `herdr` with its arguments and returns its output
 */
function workingSeats(herdr: HerdrRunner): string[] | null {
  return readAgents({ run: herdr })?.filter((a) => a.status === "working").map((a) => a.label) ?? null;
}
