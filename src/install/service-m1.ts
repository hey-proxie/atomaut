/**
 * Split out of `src/install/service.ts` so every part stays within 500 lines (max-lines burndown, module 53 declarations).,Moved: BeforeWrite, CLAUDE_ENV_LINE, CLAUDE_ENV_UNITS, Companion, NEEDS_HERDR, Program, Run, RunResult, SERVICE_COMMANDS, SERVICE_NAMES, ServiceDeps, ServiceName, TerminalPlace, TimerSource, Unit, UnitSource, UpdateChannel, WATCHDOG_INTERVAL_SECONDS, autoUpdateProgram, commandProgram, escapeXml, herdrBinary, herdrProgram, herdrSessionOfHost, hostJson, hostObject, launchdUnit, listenerProgram, liveRunsHold, must, oneshotText, parseHostObject, parseJsonOrRefuse, programFor, releaseProgram, runWithin, servicePath, sourceProgram, systemdPath, systemdQuoted, systemdUnit, systemdUserDir, terminalServiceProgram, timerText, timerUnit, toolArgv, toolEnvironment, unitFor, unitOrNull, unitProblem, updateChannel, updateChannelPath, watchdogProgram. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { agentOrgHome, hostFilePath, hostGhConfigDir, type Env } from "./paths.ts";
import { findBun } from "./bun.ts";
import { herdrConfigDir, pluginRoot, terminalProgram, terminalTarget } from "./terminal.ts";
import {
  missingSourceBuild, pluginRelease, stagedReleaseDir, type PluginRelease,
} from "./terminal-release.ts";
import { refuseUnderTests } from "../plugins/real-seams.ts";
import type { Exposure } from "../plugins/contracts/exposure.ts";
import { UPDATE_INTERVAL_SECONDS } from "./tool-versions.ts";
import { HERDR_UNIT } from "./herdr-place.ts";
import { memoryLines } from "./service-memory.ts";
import { MS_PER_SECOND } from "./time-limit.ts";
import { TOOL_HERDR_VERSION } from "./herdr-install.ts";
import { ServiceRefusal } from "./service-refusal.ts";
import { stableNode } from "./listener-service.ts";
import { REFUSED_EXIT, REFUSED_EXIT_ENV } from "./refused-exit.ts";

/** Service name -> the `atomaut` command it runs, and the arguments after it. */
export const SERVICE_COMMANDS = Object.freeze({
  instance: Object.freeze({ command: "ticket:serve", args: Object.freeze(["--no-open"]) }),
  ui: Object.freeze({ command: "ticket:ui", args: Object.freeze(["--no-open"]) }),
  watchdog: Object.freeze({ command: "ticket:watchdog", args: Object.freeze([] as string[])}),
});

export const SERVICE_NAMES = Object.freeze(["herdr", "instance", "ui", "terminal", "auto-update", "watchdog", "listener"] as const);

export type ServiceName = (typeof SERVICE_NAMES)[number];

/** How often the `watchdog` service runs `atomaut ticket:watchdog` (A11-363): the longest a stall goes unseen is a minute past its limit. */
export const WATCHDOG_INTERVAL_SECONDS = 60;

/** The services the instance's unit and the terminal's `Want=` and start after: starting either starts herdr, and a restart of either leaves it alone. */
const NEEDS_HERDR: readonly ServiceName[] = ["instance", "terminal"];

export type UpdateChannel = "release" | "main";

/** What a call to `launchctl` or `systemctl` returned. */
export type RunResult = { status: number | null; stdout: string; stderr: string };

export type Run = (file: string, args: string[]) => RunResult;

export type ServiceDeps = Readonly<{
  platform: NodeJS.Platform;
  env: Env;
  home: string;
  uid: number;
  /** The `node` the unit runs the tool with: this process's, so the service runs on the version that registered it. */
  node: string;
  /** The tool path a unit runs: `<tool>/current` for an install in version folders, else the checkout itself. */
  toolRoot: string;
  run: Run;
  exists: (path: string) => boolean;
  /** A file's text, or null when it cannot be read: the host file, herdr's plugin list and the update channel are read through it. */
  read: (path: string) => string | null;
  write: (path: string, text: string) => void;
  commands: Readonly<Record<string, string>>;
  /** The person who started the service, whose exposure program the serve step needs as the operator. */
  user: string;
  /**
   * The exposure plugin the host file enables (A11-162), loaded: it says which port a served service is served on and serves it. The default loads the bundled plugin, running its
   * programs through `run`; a test passes its own.
   */
  exposure?: (host: Record<string, unknown>) => Promise<Exposure>;
  /** Waits `ms` milliseconds, synchronously (`reloadService` and `restartService` are, as `update` is): the wait for launchd to finish a bootout. The default blocks the thread; a test passes a no-op. */
  pause?: (ms: number) => void;
}>;

/** `spawnSync` with a time limit (A11-225): a call that does not finish in `timeoutMs` is a failed result whose `stderr` names it, never a wait without an end. */
export function runWithin(file: string, args: readonly string[], timeoutMs: number): RunResult {
  // The exposure's `tailscale` goes through here when the service runs it itself, so a test that reaches it is refused as `realExec` refuses it (A11-279).
  const refused = refuseUnderTests(file, process.env);
  if (refused !== null) return { status: null, stdout: "", stderr: refused };
  const result = spawnSync(file, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: timeoutMs });
  if ((result.error as NodeJS.ErrnoException | undefined)?.code === "ETIMEDOUT") return { status: null, stdout: "", stderr: `\`${[file, ...args].join(" ")}\` did not finish within ${timeoutMs / MS_PER_SECOND}s` };
  if (result.error) return { status: null, stdout: "", stderr: result.error.message };
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

/** A second file a unit needs: the oneshot service a systemd timer starts. */
export type Companion = { path: string; text: string };

export type Unit = BeforeWrite & { manager: "launchd" | "systemd"; id: string; path: string; text: string; log: string | null; companion: Companion | null; interval: boolean };

/** What must be so before a unit is written (`prepareUnit`): the release it runs is copied into place, and a unit with nothing to run is refused, though it can still be found, stopped and asked about. */
type BeforeWrite = { release?: PluginRelease; unrunnable?: string };

/** What a service runs, before it is written for a service manager. */
type Program = Readonly<BeforeWrite & {
  description: string;
  argv: string[];
  environment: Record<string, string>;
  workingDirectory: string;
  /** Runs `atomaut`, whose exit 2 is a refusal a restart does not mend. */
  tool: boolean;
  /** Run every this many seconds, or null to run all the time. */
  everySeconds: number | null;
}>;

/** What a unit file is written from: the program, and the log file its output is appended to. */
type UnitSource = Program & { log: string };

/** Where a terminal program runs: everything it is built from but the release, and the machine's bun, or null when it has none. */
type TerminalPlace = Readonly<{ machine: Readonly<{ env: Env; home: string; session: string; port: number; root: string; path: string }>; bun: string | null }>;

/**
 * The services whose systemd units read the host's Claude token (HEY-120): herdr, whose panes the workers' `claude` inherits, and the instance, whose own `claude auth status` and probe must see the same login. The file is optional
 * (the leading `-`), so a host with no token starts as it did; it is read by systemd as the user's, and its value is never an `Environment=` line, an argument or anything this file writes. launchd units are not changed.
 */
export const CLAUDE_ENV_UNITS: readonly ServiceName[] = ["herdr", "instance"];

export const CLAUDE_ENV_LINE = "EnvironmentFile=-%h/.config/agent-org/claude.env";

/** What a systemd timer and the oneshot service it starts are written from: the unit directory, the service's file name, and the lines of its `[Service]` section that say what it runs. */
type TimerSource = Readonly<{ name: ServiceName; dir: string; service: string; description: string; body: string }>;

/**
 * Whether herdr's runs are live, saying on `warn` that its unit keeps its old name while they are. A queue that cannot be read holds no runs.
 * @param seams the live-runs reader and where warnings go
 * @param seams.liveRuns the reader of the instance's live runs
 * @param seams.warn where warnings go
 */
export function liveRunsHold(seams: { liveRuns: () => number | null; warn: (line: string) => void }): boolean {
  const live = seams.liveRuns();
  if (live === null || live === 0) return false;
  seams.warn(`atomaut update: the herdr unit keeps its old name while ${live} ${live === 1 ? "run is" : "runs are"} live; it migrates on the next quiet update`);
  return true;
}

export function must(result: RunResult, what: string) {
  if (result.status !== 0) throw new ServiceRefusal(`${what} failed: ${(result.stderr || result.stdout).trim() || `exit ${result.status}`}`);
}

/**
 * The host file's JSON object, for the exposure's own reads. Null when the file is absent. A file that is there but cannot be read, or is not a JSON
 * object, REFUSES, naming it: a page or terminal must not start, or be left on loopback, on a host file that cannot say whether it is served.
 */
export function hostObject(deps: ServiceDeps): Record<string, unknown> | null {
  const path = hostFilePath(deps.env, deps.home, deps.read);
  const text = deps.read(path);
  if (text === null) {
    if (deps.exists(path)) throw new ServiceRefusal(`${path} exists but cannot be read, so the exposure cannot be checked: make it readable, then run the command again`);
    return null;
  }
  return parseHostObject(text, `${path} is not valid JSON, so the exposure cannot be checked: fix it, then run the command again`,
    `${path} does not hold a JSON object, so the exposure cannot be checked: fix it, then run the command again`);
}

/**
 * Why systemd will not load `name`'s unit, or null when it loads (or the service is not registered, or runs under launchd). systemd's load state
 * says only `bad-setting`; the line it refused is `systemd-analyze verify`'s, such as `WorkingDirectory= path is not absolute`.
 */
export function unitProblem(name: ServiceName, deps: ServiceDeps): string | null {
  const unit = unitOrNull(name, deps);
  if (unit === null) return null;
  if (unit.manager !== "systemd" || !deps.exists(unit.path)) return null;
  const state = deps.run("systemctl", ["--user", "show", "--property=LoadState", "--value", unit.id]).stdout.trim();
  if (state !== "bad-setting" && state !== "error") return null;
  const verify = deps.run("systemd-analyze", ["--user", "verify", unit.path]);
  const lines = `${verify.stderr}\n${verify.stdout}`.split("\n").map((line) => line.trim()).filter((line) => line.includes(unit.id) && line !== "");
  return `systemd reads ${unit.id} as ${state}${lines.length > 0 ? `: ${lines.join("; ")}` : ""}`;
}

/** The unit of `name`, or null when `unitFor` refuses it over `deps`. */
export function unitOrNull(name: ServiceName, deps: ServiceDeps): Unit | null {
  try {
    return unitFor(name, deps);
  } catch (err) {
    if (err instanceof ServiceRefusal) return null;
    throw err;
  }
}

/** The unit file that runs `name`. PURE over `deps`. REFUSES a platform with neither launchd nor systemd, and a service `programFor` refuses. */
export function unitFor(name: ServiceName, deps: ServiceDeps): Unit {
  if (deps.platform !== "darwin" && deps.platform !== "linux") {
    throw new ServiceRefusal(`atomaut runs its services under launchd (macOS) or systemd (Linux), and this machine is ${deps.platform}`);
  }
  const { description, argv, environment, workingDirectory, tool, everySeconds, ...beforeWrite } = programFor(name, deps);
  const log = join(agentOrgHome(deps.env, deps.home), "logs", `${name}.log`);
  if ([...argv, ...Object.values(environment), workingDirectory, log].some((value) => /[\n\r]/.test(value))) {
    throw new ServiceRefusal("a path holds a line break, which no unit file can carry");
  }
  const source: UnitSource = { description, argv, environment, workingDirectory, tool, everySeconds, log };
  return { ...(deps.platform === "darwin" ? launchdUnit(name, deps, source) : systemdUnit(name, deps, source)), ...beforeWrite };
}

/** What `name` runs. PURE over `deps`, but for the real path of a terminal's release. REFUSES a service the command table lacks, and a terminal with no plugin installed, or with neither a release nor bun. */
function programFor(name: ServiceName, deps: ServiceDeps): Program {
  if (name === "herdr") return herdrProgram(deps);
  if (name === "instance" || name === "ui") return commandProgram(name, deps);
  if (name === "auto-update") return autoUpdateProgram(deps);
  if (name === "watchdog") return watchdogProgram(deps);
  if (name === "listener") return listenerProgram(deps);
  return terminalServiceProgram(deps);
}

/** The herdr server over `deps`. The workers' panes inherit its environment (they inherited the instance's), and its working directory is the home: a version folder can be pruned under a server that sat in it. */
function herdrProgram(deps: ServiceDeps): Program {
  const herdr = herdrBinary(servicePath(deps.env.PATH), deps.exists);
  if (herdr === null) throw new ServiceRefusal(`the herdr service runs \`herdr\`, and this machine has none on PATH. Run \`atomaut onboard\`, which installs herdr ${TOOL_HERDR_VERSION}, then start the herdr service again.`);
  const session = herdrSessionOfHost(deps);
  return { description: `herdr server for the ${session} herdr session (the workers' terminals)`, argv: [herdr, "--session", session, "server"], environment: toolEnvironment(deps),
    workingDirectory: agentOrgHome(deps.env, deps.home), tool: false, everySeconds: null };
}

/** The `atomaut` command the service `name` runs, over `deps`. */
function commandProgram(name: "instance" | "ui", deps: ServiceDeps): Program {
  const { command, args } = SERVICE_COMMANDS[name];
  if (!Object.hasOwn(deps.commands, command)) {
    throw new ServiceRefusal(`the ${name} service runs \`atomaut ${command}\`, which this version of atomaut does not have. Run \`atomaut update\` for a version that does.`);
  }
  return { description: `atomaut ${name} service (atomaut ${command})`, argv: toolArgv(deps, [command, ...args]), environment: toolEnvironment(deps), workingDirectory: deps.toolRoot, tool: true, everySeconds: null };
}

function autoUpdateProgram(deps: ServiceDeps): Program {
  if (!Object.hasOwn(deps.commands, "update")) throw new ServiceRefusal("the auto-update service runs `atomaut update`, which this version of atomaut does not have");
  const channel = updateChannel(deps);
  return {
    description: `atomaut auto-update: atomaut update${channel === "main" ? " --channel main" : ""}, every ten minutes`,
    argv: toolArgv(deps, ["update", ...(channel === "main" ? ["--channel", "main"] : [])]),
    environment: toolEnvironment(deps), workingDirectory: deps.toolRoot, tool: true, everySeconds: UPDATE_INTERVAL_SECONDS,
  };
}

function watchdogProgram(deps: ServiceDeps): Program {
  const { command } = SERVICE_COMMANDS.watchdog;
  if (!Object.hasOwn(deps.commands, command)) throw new ServiceRefusal(`the watchdog service runs \`atomaut ${command}\`, which this version of atomaut does not have. Run \`atomaut update\` for a version that does.`);
  return { description: "atomaut watchdog: atomaut ticket:watchdog, every minute, restarts the instance when it is stalled", argv: toolArgv(deps, [command]), environment: toolEnvironment(deps),
    workingDirectory: deps.toolRoot, tool: true, everySeconds: WATCHDOG_INTERVAL_SECONDS };
}

/**
 * The voice listener over `deps`: `messaging:listen`, run by node itself so that node is the program macOS gives the microphone to, and no shell or wrapper stands between launchd and it. A refusal of it
 * is not restarted, as no tool daemon's is (`launchdUnit`). It is started by `atomaut start listener` and never by onboard: an
 * always-on microphone is switched on on purpose. REFUSES a machine that is not a Mac (on Linux the `chairman-listen` host unit is the listener, and a second one would fight it for the lock), and a tool with no `messaging:listen`.
 */
function listenerProgram(deps: ServiceDeps): Program {
  const command = "messaging:listen";
  if (deps.platform !== "darwin") throw new ServiceRefusal("the listener service runs on macOS; on Linux the chairman-listen host unit runs `messaging:listen`");
  if (!Object.hasOwn(deps.commands, command)) throw new ServiceRefusal(`the listener service runs \`atomaut ${command}\`, which this version of atomaut does not have. Run \`atomaut update\` for a version that does.`);
  return { description: `atomaut listener service (atomaut ${command}): the voice microphone loop`, argv: toolArgv({ ...deps, node: stableNode(deps.node, deps.exists) }, [command]),
    environment: toolEnvironment(deps), workingDirectory: deps.toolRoot, tool: true, everySeconds: null };
}

function terminalServiceProgram(deps: ServiceDeps): Program {
  const root = pluginRoot(deps.read(join(herdrConfigDir(deps.env, deps.home), "plugins.json")));
  if (root === null) throw new ServiceRefusal(`the terminal service runs herdr web ui, which herdr has not installed. Run \`atomaut onboard\`, which installs it at its newest release tag.`);
  const path = servicePath(deps.env.PATH);
  const release = pluginRelease(root, deps);
  const { session, port } = terminalTarget(hostJson(deps));
  const service = { description: `herdr web terminal for the ${session} herdr session, on 127.0.0.1:${port}`, tool: false, everySeconds: null };
  const place = { machine: { env: deps.env, home: deps.home, session, port, root, path }, bun: findBun(deps.home, path, deps.exists) };
  return { ...service, ...(release === null ? sourceProgram(place, deps.exists) : releaseProgram(place, release)) };
}

/** The program of a plugin with a prebuilt release, at `place`: the copy of `release` under the agent-org home, which `prepareUnit` makes. */
function releaseProgram(place: TerminalPlace, release: PluginRelease) {
  const { machine, bun } = place;
  return { ...terminalProgram({ ...machine, bun, release: stagedReleaseDir(machine.env, machine.home, release.name), launcher: release.launcher }), release };
}

/** The program of a plugin with no release, at `place`, built from its source: with no build either, asked of `exists`, it has nothing to run. REFUSES a machine with no bun. */
function sourceProgram(place: TerminalPlace, exists: (path: string) => boolean) {
  const { machine, bun } = place;
  if (bun === null) throw new ServiceRefusal("the terminal service runs on bun, and this machine has none in ~/.bun/bin or on PATH. Run `atomaut onboard`, which installs it.");
  const program = terminalProgram({ ...machine, bun });
  if (missingSourceBuild(machine.root, exists).length === 0) return program;
  return { ...program, unrunnable: `herdr web ui at ${machine.root} has no prebuilt release and no build, so the terminal service has nothing to run. Run \`atomaut doctor --fix\`` };
}

/** The command line that runs `atomaut` with `args`, on the node and the tool checkout `deps` names. */
function toolArgv(deps: ServiceDeps, args: readonly string[]): string[] {
  return [deps.node, join(deps.toolRoot, "src", "bin.ts"), ...args];
}

/**
 * The environment a service that runs for `deps` is given. `gh` is the workers' account the host file declares, else the one the person who started it named: an org host's `gh` wrapper refuses a
 * call that names none, and a service has no workspace id for it to route by. `herdr`, `claude`, `gh` and `git` are found on the PATH of the person who started it: a service gets no login shell's.
 */
function toolEnvironment(deps: ServiceDeps): Record<string, string> {
  const host = hostFilePath(deps.env, deps.home, deps.read);
  const gh = hostGhConfigDir(deps.read(host)) ?? (deps.env.GH_CONFIG_DIR || null);
  return {
    ATOMAUT_HOST: host,
    ATOMAUT_HOME: agentOrgHome(deps.env, deps.home),
    ...(gh === null ? {} : { GH_CONFIG_DIR: gh }),
    PATH: servicePath(deps.env.PATH),
  };
}

/**
 * The PATH a service runs with: the caller's, without a relative or empty entry and without a project's `node_modules/.bin`, which `pnpm run` and `pnpm exec`
 * put first and which would then answer for `git`, `gh` and `claude` in every run.
 */
export const servicePath = (path: string | undefined) =>
  (path ?? "").split(":").filter((dir) => dir.startsWith("/") && !/\/node_modules\/\.bin\/?$/.test(dir)).join(":") || "/usr/local/bin:/usr/bin:/bin";

/** The herdr session ticket mode runs in, from the host file: `tickets.herdrSession`, `tickets` when it names none. REFUSES a host file that cannot be read. */
export function herdrSessionOfHost(deps: ServiceDeps): string {
  return terminalTarget(hostJson(deps, "herdr")).session;
}

/**
 * The host file's JSON, which names the terminal's session and port. REFUSES, naming the file, one that cannot be read or is not a JSON object:
 * a terminal started on the defaults would serve another herdr session and port than the host file means, and say nothing.
 */
function hostJson(deps: ServiceDeps, service: "terminal" | "herdr" = "terminal"): Record<string, unknown> {
  const path = hostFilePath(deps.env, deps.home, deps.read);
  const text = deps.read(path);
  const reads = service === "herdr" ? "its herdr session" : "its herdr session and port";
  if (text === null) throw new ServiceRefusal(`the ${service} service reads ${reads} from the host file, and ${path} cannot be read. Run \`atomaut onboard\` first.`);
  return parseHostObject(text, `the ${service} service reads ${reads} from the host file, and ${path} is not valid JSON. Fix it, then start the ${service} service again.`,
    `${path} does not hold a JSON object, so the ${service} service has no herdr session${service === "terminal" ? " or port to serve" : ""}`);
}

/** The host file's text as a JSON object. `notJson` and `notObject` are the refusals for text that is not JSON and for JSON that is not an object. */
function parseHostObject(text: string, notJson: string, notObject: string): Record<string, unknown> {
  const parsed = parseJsonOrRefuse(text, notJson);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new ServiceRefusal(notObject);
  return parsed as Record<string, unknown>;
}

function parseJsonOrRefuse(text: string, refusal: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new ServiceRefusal(refusal);
  }
}

/** The first `herdr` in `path` that exists: a unit's `ExecStart` is an absolute path, and a service gets no login shell's PATH to find it by. Null when there is none. */
function herdrBinary(path: string, exists: (path: string) => boolean): string | null {
  return path.split(":").map((dir) => join(dir, "herdr")).find((candidate) => exists(candidate)) ?? null;
}

/** The channel `auto-update` follows: `main` when `<home>/update-channel` says so, `release` otherwise. */
export function updateChannel(deps: Pick<ServiceDeps, "env" | "home" | "read">): UpdateChannel {
  return deps.read(updateChannelPath(deps.env, deps.home))?.trim() === "main" ? "main" : "release";
}

/** The file that names the channel `auto-update` follows; absent or anything else is `release`. */
export const updateChannelPath = (env: Env, home: string) => join(agentOrgHome(env, home), "update-channel");

/** The launchd plist for `name`. PURE over `deps`. A `tool` daemon's asks `bin.ts` to exit 0 on a refusal, which is how launchd is told not to restart it (`refused-exit.ts`). */
function launchdUnit(name: ServiceName, deps: ServiceDeps, { argv, environment, workingDirectory, tool, everySeconds, log }: UnitSource): Unit {
  const id = `io.github.atomaut.${name}`;
  const strings = (values: string[]) => values.map((value) => `    <string>${escapeXml(value)}</string>`).join("\n");
  const variables = tool && everySeconds === null ? { ...environment, [REFUSED_EXIT_ENV]: "0" } : environment;
  const env = Object.entries(variables).map(([key, value]) => `    <key>${key}</key>\n    <string>${escapeXml(value)}</string>`).join("\n");
  // A daemon starts at load and again after a crash; an interval job runs every `everySeconds`, and not at load, so a login is not an update.
  const schedule = everySeconds === null
    ? `  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key>
    <false/>
  </dict>
  <key>ThrottleInterval</key>
  <integer>10</integer>`
    : `  <key>StartInterval</key>
  <integer>${everySeconds}</integer>
  <key>RunAtLoad</key>
  <false/>`;
  const text = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${id}</string>
  <key>ProgramArguments</key>
  <array>
${strings(argv)}
  </array>
  <key>EnvironmentVariables</key>
  <dict>
${env}
  </dict>
  <key>WorkingDirectory</key>
  <string>${escapeXml(workingDirectory)}</string>
${schedule}
  <key>StandardOutPath</key>
  <string>${escapeXml(log)}</string>
  <key>StandardErrorPath</key>
  <string>${escapeXml(log)}</string>
</dict>
</plist>
`;
  return { manager: "launchd", id, path: join(deps.home, "Library", "LaunchAgents", `${id}.plist`), text, log, companion: null, interval: everySeconds !== null };
}

const escapeXml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The systemd units for `name`: a service that restarts on failure, or a oneshot service with the timer that starts it. PURE over `deps`. */
function systemdUnit(name: ServiceName, deps: ServiceDeps, { description, argv, environment, workingDirectory, tool, everySeconds }: UnitSource): Unit {
  const dir = systemdUserDir(deps);
  const service = `atomaut-${name}.service`;
  const memory = memoryLines(name);
  const body = `WorkingDirectory=${systemdPath(workingDirectory)}
ExecStart=${argv.map(systemdQuoted).join(" ")}
${Object.entries(environment).map(([key, value]) => `Environment=${systemdQuoted(`${key}=${value}`)}`).join("\n")}${CLAUDE_ENV_UNITS.includes(name) ? `\n${CLAUDE_ENV_LINE}` : ""}`;
  if (everySeconds !== null) return timerUnit({ name, dir, service, description, body });
  // `Wants=` plus `After=` and nothing stronger: starting the instance or the terminal starts herdr, and restarting either leaves it running (systemd carries a restart only through `Requires=`, `BindsTo=` and `PartOf=`).
  const herdr = NEEDS_HERDR.includes(name) ? `Wants=${HERDR_UNIT.systemd}\n` : "";
  const text = `[Unit]
Description=${description}
${herdr}After=network-online.target${herdr === "" ? "" : ` ${HERDR_UNIT.systemd}`}

[Service]
Type=simple
${body}${memory === "" ? "" : `\n${memory}`}
${tool ? `# Exit ${REFUSED_EXIT} is a refusal (a host file that does not parse, a port in use), which a restart does not mend.\n` : ""}Restart=on-failure
RestartSec=10
${tool ? `RestartPreventExitStatus=${REFUSED_EXIT}\n` : ""}
[Install]
WantedBy=default.target
`;
  return { manager: "systemd", id: service, path: join(dir, service), text, log: null, companion: null, interval: false };
}

/** A systemd value in double quotes: `%` is a specifier, `$` a variable, and `\` and `"` are the quoting's own. */
const systemdQuoted = (text: string) => `"${text.replace(/\\/g, "\\\\").replace(/"/g, "\\\"").replace(/%/g, "%%").replace(/\$/g, "$$$$")}"`;

/** A systemd path with no quotes, as `WorkingDirectory=` takes it: systemd reads a quote as part of the path and refuses the unit. Only `%` is a specifier there. */
const systemdPath = (text: string) => text.replace(/%/g, "%%");

/** Where the systemd units of the person `deps` acts for are. */
export const systemdUserDir = (deps: ServiceDeps): string => join(deps.home, ".config", "systemd", "user");

/** A timer and the oneshot service it starts, from `source`. `OnCalendar` with `Persistent` runs a missed run once the machine is up again. */
function timerUnit(source: TimerSource): Unit {
  const { name, dir, service } = source;
  const timer = `atomaut-${name}.timer`;
  const companion = { path: join(dir, service), text: oneshotText(source) };
  return { manager: "systemd", id: timer, path: join(dir, timer), text: timerText(source), log: null, companion, interval: true };
}

/**
 * The oneshot service of the timer for `name`, with its `description` and `body`. The watchdog runs every minute, on the minute, and a run that hangs is ended by systemd: a probe waits 30 s at most, so
 * ninety seconds is a run that is stuck. A missed minute is not made up (`Persistent` is off).
 */
function oneshotText({ name, description, body }: TimerSource): string {
  return `[Unit]
Description=${description}

[Service]
Type=oneshot
${name === "watchdog" ? "TimeoutStartSec=90\n" : ""}${body}
`;
}

function timerText({ name, description, service }: TimerSource): string {
  const schedule = name === "watchdog" ? "OnCalendar=minutely\nAccuracySec=1s\nRandomizedDelaySec=0\nPersistent=false" : "OnCalendar=*:0/10\nRandomizedDelaySec=60\nPersistent=true";
  return `[Unit]
Description=${description}

[Timer]
${schedule}
Unit=${service}

[Install]
WantedBy=timers.target
`;
}
