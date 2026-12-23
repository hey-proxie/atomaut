/**
 * The host's real seams of the tool-update command: how the three installed versions are read, what each tool should reach, the daemon's settings, the moves, the reverts and the scratch smoke start.
 * Each external call is behind an argument, so a test drives them against a scratch home. The tool and smoke names those seams answer for live here too.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { herdrAgentName, readAgents } from "../herdr-agents.ts";

export const TOOLS = ["codex-cli", "codex-daemon", "claude-code"] as const;
export type Tool = (typeof TOOLS)[number];
export type Versions = Record<Tool, string>;

export type SmokeKind = "reviewer" | "worker";
/** Which tools each smoke exercises: a reviewer is Codex (the CLI starts it, the daemon serves it), a worker is Claude Code. */
export const SMOKES: readonly { kind: SmokeKind; product: "codex" | "claude"; tools: readonly Tool[] }[] = [
  { kind: "reviewer", product: "codex", tools: ["codex-cli", "codex-daemon"] },
  { kind: "worker", product: "claude", tools: ["claude-code"] },
];

/**
 * What the seam saw. `opened: false` is a scratch pane that could not be made (herdr unreachable), which proves nothing either way. `started: false` is an agent that did not
 * reach readiness inside the bound, with whatever the pane said. `pane: null` is a pane that could not be read after a start that reported ready.
 */
export type SmokeRaw = { opened: false, why: string } | { opened: true, started: boolean, pane: string | null, why?: string };
export const describe = (cause: unknown): string => String((cause as Error)?.message ?? cause).split("\n")[0].slice(0, 160);

/** The registry's answer for the newest Claude Code release (the package the native installer's `claude` is built from). */
const CLAUDE_REGISTRY_LATEST = "https://registry.npmjs.org/@anthropic-ai/claude-code/latest";

const run = (program: string, args: string[], timeout = 60_000): string => execFileSync(program, args, { encoding: "utf8", timeout, stdio: ["ignore", "pipe", "pipe"] });
const causeOf = (cause: unknown): string => {
  const { stderr } = cause as { stderr?: unknown };
  return String(stderr ?? "").trim().split("\n")[0] || describe(cause);
};

/**
 * The newer of two `major.minor.patch` strings by number.
 * @param first a `major.minor.patch` version
 * @param second the version to compare it with
 */
const newer =(first: string, second: string): string => {
  const [firstParts, secondParts] = [first, second].map((v) => v.split(".").map((n) => Number.parseInt(n, 10) || 0));
  for (let i = 0; i < 3; i += 1) if ((firstParts[i] ?? 0) !== (secondParts[i] ?? 0)) return (firstParts[i] ?? 0) > (secondParts[i] ?? 0) ? first : second;
  return first;
};
const versionOfRelease = (name: string): string => name.replace(/-(?:x86_64|aarch64|arm64)[\w-]*$/, "");

/** The directories and the runners the host's seams share. */
type SeamContext = { paths: HostPaths; codex: ReturnType<typeof codexCaller>; runProgram: typeof run };
/** The scratch workspace a smoke start made, once herdr has named it. */
type ScratchWorkspace = { workspace?: string };
type HostPaths = { standalone: string; daemonPackages: string; daemonState: string; claudeLink: string; claudeVersions: string };

/**
 * The host's real seams, for `home`. Exported with every external call behind an argument so a test can drive each one against a scratch home.
 * Claude's target is the package registry's latest, read with `curl`, because this tool spawns no npm (`no-npm-spawn.test.ts`).
 * @param io the host's seams and the places they read, all optional
 * @param io.home the home directory the seams read, the host's by default
 * @param io.runProgram runs a program and returns its output, the real one by default
 * @param io.herdr runs `herdr` with its arguments and returns its output
 */
export function hostSeams({ home = homedir(), runProgram = run, herdr = (args) => run("herdr", args, 120_000) }: { home?: string, runProgram?: typeof run, herdr?: (args: string[]) => string } = {}) {
  return seamsOf({ paths: hostPaths(home), codex: codexCaller(home, runProgram), runProgram }, herdr);
}

/**
 * The seams the command calls, over the host's paths and runners.
 * @param ctx the seam paths and runners
 * @param herdr runs `herdr` with its arguments and returns its output
 */
function seamsOf(ctx: SeamContext, herdr: (args: string[]) => string) {
  return {
    installed: (): Versions => readInstalledVersions(ctx.codex, ctx.runProgram),
    targets: (claudePin?: string): Partial<Record<Tool, string>> => readTargets(ctx, claudePin),
    working: (): string[] | null => workingSeats(herdr),
    pinDaemonReading: (): string => daemonPinReading(ctx.paths.daemonState),
    pinDaemon: (): string => pinDaemonOff(ctx.paths.daemonState),
    move: (tool: Tool, to: string): void => moveTool(ctx, tool, to),
    revert: (tool: Tool, to: string): void => revertTool(ctx, tool, to),
    smoke: (kind: SmokeKind, startArgs: string[]): SmokeRaw => smokeScratchPane(herdr, kind, startArgs),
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
 * The targets of the three tools: Codex's newest auto-update file for both of its tools, and Claude Code's pin or the registry's latest.
 * @param ctx the seam paths and runners
 * @param claudePin the Claude Code version the caller pinned, when it did
 */
function readTargets(ctx: SeamContext, claudePin?: string): Partial<Record<Tool, string>> {
  const latest = latestCodexTarget(ctx.paths);
  const claude = claudePin === undefined ? registryClaudeVersion(ctx.runProgram) : claudePin;
  return { "codex-cli": latest, "codex-daemon": latest, "claude-code": claude };
}

/**
 * The newest Codex target any of the two auto-update files names, or `undefined` when neither names one.
 * @param paths the host's paths
 */
function latestCodexTarget(paths: HostPaths): string | undefined {
  const files = [join(paths.daemonPackages, "auto-update-version"), join(paths.standalone, "auto-update-version")].map(readTarget).filter((v): v is string => v !== undefined);
  return files.length === 0 ? undefined : files.reduce(newer);
}

/**
 * The version the registry names as Claude Code's latest, or `undefined` when the registry does not answer with one.
 * @param runProgram runs `curl` with its arguments and returns its output
 */
function registryClaudeVersion(runProgram: typeof run): string | undefined {
  try {
    const reported = JSON.parse(runProgram("curl", ["-fsS", "--max-time", "20", CLAUDE_REGISTRY_LATEST], 30_000)).version;
    return typeof reported === "string" && reported !== "" ? reported : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The labels of the seats that are mid-turn in herdr's listing, or `null` when the listing could not be read.
 * @param herdr runs `herdr` with its arguments and returns its output
 */
function workingSeats(herdr: (args: string[]) => string): string[] | null {
  return readAgents(herdr)?.filter((a) => a.status === "working").map((a) => a.label) ?? null;
}

/**
 * What switching the daemon's own update loop off would do, as words, without doing it.
 * @param daemonState the daemon's state directory
 */
function daemonPinReading(daemonState: string): string {
  const file = join(daemonState, "settings.json");
  const settings = readDaemonSettings(file);
  if (settings.updater?.autoUpdateEnabled === false) return `already off (${file})`;
  return `ON (${existsSync(file) ? file : `${file} is missing, which is the default`}); a run switches it off`;
}

/**
 * Switches the daemon's own update loop off, unless it is off already, and returns what it did, as words.
 * @param daemonState the daemon's state directory
 */
function pinDaemonOff(daemonState: string): string {
  const file = join(daemonState, "settings.json");
  const settings = readDaemonSettings(file);
  if (settings.updater?.autoUpdateEnabled === false) return `already off (${file})`;
  writeDaemonSettingsOff({ daemonState, file, settings });
  return `switched off (${file}, \`updater.autoUpdateEnabled=false\`; the running loop honouring it without a restart is NOT measured)`;
}

/**
 * Writes the daemon's settings file back with `updater.autoUpdateEnabled` false, through a temporary file renamed over it.
 * @param options the settings to write
 * @param options.daemonState the daemon's state directory
 * @param options.file the daemon's settings file
 * @param options.settings the settings as they are now
 */
function writeDaemonSettingsOff({ daemonState, file, settings }: { daemonState: string; file: string; settings: ReturnType<typeof readDaemonSettings> }): void {
  mkdirSync(daemonState, { recursive: true });
  const tmp = `${file}.agent-tool-update`;
  writeFileSync(tmp, `${JSON.stringify({ ...settings, updater: { ...(settings.updater ?? {}), autoUpdateEnabled: false } }, null, 2)}\n`);
  renameSync(tmp, file);
}

/**
 * Moves one tool to `to`, through the program that installs it.
 * @param ctx the seam paths and runners
 * @param tool the tool to move
 * @param to the version to install
 */
function moveTool(ctx: SeamContext, tool: Tool, to: string): void {
  if (tool === "codex-cli") ctx.codex(["update"], 300_000);
  else if (tool === "codex-daemon") ctx.codex(["app-server", "daemon", "update", "--from-cli", "--yes"], 300_000);
  else ctx.runProgram("claude", ["install", to], 300_000);
}

/**
 * Points a tool back at `to`: its release directory where one is kept, else a fresh install of that version.
 * @param ctx the seam paths and runners
 * @param tool the tool to revert
 * @param to the version to point back at
 */
function revertTool(ctx: SeamContext, tool: Tool, to: string): void {
  if (tool === "codex-cli") flip(join(ctx.paths.standalone, "current"), releaseDir(ctx.paths.standalone, to));
  else if (tool === "codex-daemon") revertCodexDaemon(ctx, to);
  else revertClaudeCode(ctx, to);
}

/**
 * Points the Codex daemon back at `to`, then restarts the daemon so it runs that release.
 * @param ctx the seam paths and runners
 * @param to the version to point back at
 */
function revertCodexDaemon(ctx: SeamContext, to: string): void {
  flip(join(ctx.paths.daemonPackages, "current"), releaseDir(ctx.paths.daemonPackages, to));
  ctx.codex(["app-server", "daemon", "restart"], 120_000);
}

/**
 * Points Claude Code back at `to` when its version directory is kept, else installs that version.
 * @param ctx the seam paths and runners
 * @param to the version to point back at
 */
function revertClaudeCode(ctx: SeamContext, to: string): void {
  const dir = join(ctx.paths.claudeVersions, to);
  if (existsSync(dir)) flip(ctx.paths.claudeLink, dir);
  else ctx.runProgram("claude", ["install", to], 300_000);
}

/**
 * One scratch workspace in herdr's `org` session, started the way the org starts a seat, read, and CLOSED on every road.
 * @param herdr runs `herdr` with its arguments and returns its output
 * @param kind the seat kind to smoke-start
 * @param startArgs the arguments the seat is started with
 */
function smokeScratchPane(herdr: (args: string[]) => string, kind: SmokeKind, startArgs: string[]): SmokeRaw {
  const product = SMOKES.find((s) => s.kind === kind)!.product;
  const name = herdrAgentName(`smoke-${kind}-${Date.now().toString(36)}`);
  const { scratch, noteWorkspace } = scratchWorkspaceRecorder();
  try {
    return openScratchPane({ herdr, name, product, startArgs, noteWorkspace });
  } catch (cause) {
    return { opened: false, why: causeOf(cause) };
  } finally {
    if (scratch.workspace !== undefined) closeSmokeWorkspace({ herdr, workspace: scratch.workspace });
  }
}

function scratchWorkspaceRecorder() {
  const scratch: ScratchWorkspace = {};
  const noteWorkspace = (workspace: string | undefined): void => {
    scratch.workspace = workspace;
  };
  return { scratch, noteWorkspace };
}

/**
 * Makes the scratch workspace, starts the seat in its pane and reads the pane. The workspace is handed to `noteWorkspace` as soon as herdr names it, so the caller can close it.
 * @param options the scratch pane to open
 * @param options.herdr runs `herdr` with its arguments and returns its output
 * @param options.name the workspace's label and the agent's name
 * @param options.product the product the seat runs
 * @param options.startArgs the arguments the seat is started with
 * @param options.noteWorkspace receives the workspace's id as soon as herdr names it
 */
function openScratchPane({ herdr, name, product, startArgs, noteWorkspace }: { herdr: (args: string[]) => string; name: string; product: string; startArgs: string[]; noteWorkspace: (workspace: string | undefined) => void }): SmokeRaw {
  const created = JSON.parse(herdr(["--session", "org", "workspace", "create", "--label", name, "--no-focus"]));
  const workspace = created?.result?.workspace?.workspace_id;
  noteWorkspace(workspace);
  const pane = created?.result?.root_pane?.pane_id;
  if (typeof workspace !== "string" || typeof pane !== "string") return { opened: false, why: "herdr's workspace answer names no pane" };
  const start = startScratchAgent({ herdr, name, product, pane, startArgs });
  const screen = readScratchScreen(herdr, name);
  return { opened: true, started: start.started, pane: screen, ...(start.why === undefined ? {} : { why: start.why }) };
}

/**
 * Starts the seat in the scratch pane, and says why when herdr refused.
 * @param options the start to make
 * @param options.herdr runs `herdr` with its arguments and returns its output
 * @param options.name the agent's name
 * @param options.product the product the seat runs
 * @param options.pane the pane to start it in
 * @param options.startArgs the arguments the seat is started with
 */
function startScratchAgent({ herdr, name, product, pane, startArgs }: { herdr: (args: string[]) => string; name: string; product: string; pane: string; startArgs: string[] }): { started: boolean; why?: string } {
  try {
    herdr(["--session", "org", "agent", "start", name, "--kind", product, "--pane", pane, "--timeout", "90000", "--", ...startArgs]);
    return { started: true };
  } catch (cause) {
    return { started: false, why: causeOf(cause) };
  }
}

/**
 * The scratch agent's pane as herdr shows it now, or `null` when the pane cannot be read.
 * @param herdr runs `herdr` with its arguments and returns its output
 * @param name the agent's name
 */
function readScratchScreen(herdr: (args: string[]) => string, name: string): string | null {
  try {
    return herdr(["--session", "org", "agent", "read", name, "--source", "recent", "--lines", "40"]);
  } catch {
    return null;
  }
}

function closeSmokeWorkspace({ herdr, workspace }: { herdr: (args: string[]) => string; workspace: string }): void {
  try {
    herdr(["--session", "org", "workspace", "close", workspace]);
  } catch {
    // eslint-disable-next-line clean-code-book/ai-no-inline-comments -- an empty catch gives its reason (no-empty)
    // reported by the next run's `unknown` seat; nothing to add here
  }
}

/**
 * The three installed versions, read from the three programs. Throws, naming the tool, when one cannot be read.
 * @param codex runs the `codex` seam with its arguments and an optional timeout
 * @param runProgram runs a program with its arguments and returns its output
 */
function readInstalledVersions(codex: ReturnType<typeof codexCaller>, runProgram: typeof run): Versions {
  return {
    "codex-cli": versionReading("codex-cli", () => codexCliVersion(codex)),
    "codex-daemon": versionReading("codex-daemon", () => codexDaemonVersion(codex)),
    "claude-code": versionReading("claude-code", () => claudeCodeVersion(runProgram)),
  };
}

/**
 * The version a tool reads, or a throw that names the tool and the cause.
 * @param tool the tool being read
 * @param read reads the version
 */
function versionReading(tool: Tool, read: () => string): string {
  try {
    return read();
  } catch (cause) {
    throw new Error(`${tool}: ${causeOf(cause)}`);
  }
}

/**
 * Codex's CLI version, from `codex --version`.
 * @param codex runs the `codex` seam with its arguments
 */
function codexCliVersion(codex: ReturnType<typeof codexCaller>): string {
  const version = /codex-cli (\S+)/.exec(codex(["--version"]))?.[1];
  if (version === undefined) {
    throw new Error("no version in `codex --version`");
  }
  return version;
}

/**
 * Codex's daemon version, from `codex app-server daemon version`.
 * @param codex runs the `codex` seam with its arguments
 */
function codexDaemonVersion(codex: ReturnType<typeof codexCaller>): string {
  const reported = JSON.parse(codex(["app-server", "daemon", "version"])).appServerVersion;
  if (typeof reported !== "string") throw new Error("`codex app-server daemon version` names no appServerVersion (is the daemon running?)");
  return reported;
}

/**
 * Claude Code's version, from `claude --version`.
 * @param runProgram runs a program with its arguments and returns its output
 */
function claudeCodeVersion(runProgram: typeof run): string {
  const version = /^(\S+) \(Claude Code\)/.exec(runProgram("claude", ["--version"]).trim())?.[1];
  if (version === undefined) {
    throw new Error("no version in `claude --version`");
  }
  return version;
}

/**
 * The version a target file names, or `undefined` when the file is missing or empty.
 * @param file the auto-update target file
 */
function readTarget(file: string): string | undefined {
  try {
    return versionOfRelease(readFileSync(file, "utf8").trim()) || undefined;
  } catch {
    return undefined;
  }
}

/**
 * The release directory of `version` under a package's `releases`, named by its version. Throws when there is none.
 * @param packages the package directory that holds `releases`
 * @param version the version whose release directory is wanted
 */
function releaseDir(packages: string, version: string): string {
  const name = readdirSync(join(packages, "releases")).find((entry) => versionOfRelease(entry) === version);
  if (name === undefined) throw new Error(`no release directory for ${version} under ${join(packages, "releases")}`);
  return join(packages, "releases", name);
}

/**
 * Point `link` at `to`, atomically: a symlink made beside it and renamed over it, so there is never an instant with no link.
 * @param link the symlink to point
 * @param to the directory it should point at
 */
function flip(link: string, to: string): void {
  const next = `${link}.agent-tool-update`;
  clearPreviousLink(next);
  symlinkSync(to, next);
  renameSync(next, link);
}

/**
 * Moves the link left beside a flip out of the way, as `.old`, when there is one.
 * @param next the link left beside the flip
 */
function clearPreviousLink(next: string): void {
  try {
    renameSync(next, `${next}.old`);
  } catch {
    // eslint-disable-next-line clean-code-book/ai-no-inline-comments -- an empty catch gives its reason (no-empty)
    // none left behind
  }
}

/**
 * The `codex` seam for `home`: the CLI on PATH, or the one the standalone installer leaves in `~/.local/bin`.
 * @param home the home directory to look in
 * @param runProgram runs a program with its arguments and returns its output
 */
function codexCaller(home: string, runProgram: typeof run): (args: string[], timeout?: number) => string {
  return (args: string[], timeout?: number) => {
    for (const candidate of ["codex", join(home, ".local", "bin", "codex")]) {
      const out = runCodexOnce({ candidate, args, timeout, runProgram });
      if (out !== null) return out;
    }
    throw new Error("no `codex` on PATH or in ~/.local/bin");
  };
}

function runCodexOnce({ candidate, args, timeout, runProgram }: { candidate: string; args: string[]; timeout?: number; runProgram: typeof run; }): string | null {
  try {
    return runProgram(candidate, args, timeout);
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code !== "ENOENT") throw cause;
    return null;
  }
}

/**
 * The daemon's settings file as an object, `{}` when it is missing. Throws when the file is not a JSON object.
 * @param file the daemon's settings file
 */
function readDaemonSettings(file: string): Record<string, any> {
  if (!existsSync(file)) return {};
  const parsed = JSON.parse(readFileSync(file, "utf8"));
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error(`${file} is not a JSON object`);
  return parsed;
}
