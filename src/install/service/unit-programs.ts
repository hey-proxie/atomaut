// @ts-check
/** What each service runs, as a program: its command line, environment and folder, which a unit file is then written from. */
import { join } from "node:path";
import { findBun } from "../programs/bun.ts";
import { TOOL_HERDR_VERSION } from "../herdr/herdr-install.ts";
import { stableNode } from "./listener-service.ts";
import { agentOrgHome, hostFilePath, hostGhConfigDir, type Env } from "../paths.ts";
import { ServiceRefusal } from "./service-refusal.ts";
import { herdrConfigDirectory, pluginRoot, terminalProgram, terminalTarget } from "../terminal.ts";
import { missingSourceBuild, pluginRelease, stagedReleaseDirectory } from "../terminal-holder/terminal-release.ts";
import type { PluginRelease } from "../terminal-holder/index.types.ts";
import { UPDATE_INTERVAL_SECONDS } from "../tool-copy/tool-versions.ts";
import { herdrSessionOfHost, hostJson } from "./host-file-reads.ts";
import type { Program, ServiceDeps, ServiceName, UpdateChannel } from "./service-types.ts";

/** Service name -> the `atomaut` command it runs, and the arguments after it. */
export const SERVICE_COMMANDS = Object.freeze({
  instance: Object.freeze({ command: "ticket:serve", args: Object.freeze(["--no-open"]) }),
  ui: Object.freeze({ command: "ticket:ui", args: Object.freeze(["--no-open"]) }),
  watchdog: Object.freeze({ command: "ticket:watchdog", args: Object.freeze([] as string[])}),
});

/** How often the `watchdog` service runs `atomaut ticket:watchdog` (A11-363): the longest a stall goes unseen is a minute past its limit. */
export const WATCHDOG_INTERVAL_SECONDS = 60;

/** The file that names the channel `auto-update` follows; absent or anything else is `release`.
 * @param env the environment, which may name the agent-org home
 * @param home the person's home folder, which the agent-org home is under when the environment names none
 */
export const updateChannelPath = (env: Env, home: string) => join(agentOrgHome(env, home), "update-channel");

/**
 * The PATH a service runs with: the caller's, without a relative or empty entry and without a project's `node_modules/.bin`, which `pnpm run` and `pnpm exec`
 * put first and which would then answer for `git`, `gh` and `claude` in every run.
 * @param path the PATH the caller has, which may be unset
 */
export const servicePath = (path: string | undefined) =>
  (path ?? "").split(":").filter((dir) => dir.startsWith("/") && !/\/node_modules\/\.bin\/?$/.test(dir)).join(":") || "/usr/local/bin:/usr/bin:/bin";

/** What `name` runs. PURE over `deps`, but for the real path of a terminal's release. REFUSES a service the command table lacks, and a terminal with no plugin installed, or with neither a release nor bun. */
export function programFor(name: ServiceName, deps: ServiceDeps): Program {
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

/**
 * The `atomaut` command the service `name` runs, over `deps`. A command the table lacks is refused by name, so a checkout older than the split says so and starts nothing.
 */
function commandProgram(name: "instance" | "ui", deps: ServiceDeps): Program {
  const { command, args } = SERVICE_COMMANDS[name];
  if (!Object.hasOwn(deps.commands, command)) {
    throw new ServiceRefusal(`the ${name} service runs \`atomaut ${command}\`, which this version of atomaut does not have. Run \`atomaut update\` for a version that does.`);
  }
  return { description: `atomaut ${name} service (atomaut ${command})`, argv: toolArgv(deps, [command, ...args]), environment: toolEnvironment(deps), workingDirectory: deps.toolRoot, tool: true, everySeconds: null };
}

/**
 * On a ticket-mode machine nothing else moves the tool, so without this a merged fix never reached the running instance.
 * @param deps the machine
 */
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
 * is not restarted, as no tool daemon's is (`launchdUnit`). It is started by `atomaut start listener`, or by `atomaut plugin` as it turns messaging on (HEY-374), and never by onboard: an
 * always-on microphone is switched on on purpose. REFUSES a machine that is not a Mac (on Linux the `chairman-listen` host unit is the listener, and a second one would fight it for the lock), and a tool with no `messaging:listen`.
 */
function listenerProgram(deps: ServiceDeps): Program {
  const command = "messaging:listen";
  if (deps.platform !== "darwin") throw new ServiceRefusal("the listener service runs on macOS; on Linux the chairman-listen host unit runs `messaging:listen`");
  if (!Object.hasOwn(deps.commands, command)) throw new ServiceRefusal(`the listener service runs \`atomaut ${command}\`, which this version of atomaut does not have. Run \`atomaut update\` for a version that does.`);
  return { description: `atomaut listener service (atomaut ${command}): the voice microphone loop`, argv: toolArgv({ ...deps, node: stableNode(deps.node, deps.exists) }, [command]),
    environment: toolEnvironment(deps), workingDirectory: deps.toolRoot, tool: true, everySeconds: null };
}

/**
 * The terminal runs herdr web ui against ticket mode's herdr session (`terminal.ts`), so the board can link each run to its live worker.
 * @param deps the machine
 */
function terminalServiceProgram(deps: ServiceDeps): Program {
  const root = pluginRoot(deps.read(join(herdrConfigDirectory(deps.env, deps.home), "plugins.json")));
  if (root === null) throw new ServiceRefusal(`the terminal service runs herdr web ui, which herdr has not installed. Run \`atomaut onboard\`, which installs it at its newest release tag.`);
  const path = servicePath(deps.env.PATH);
  const release = pluginRelease(root, deps);
  const { session, port } = terminalTarget(hostJson(deps));
  const service = { description: `herdr web terminal for the ${session} herdr session, on 127.0.0.1:${port}`, tool: false, everySeconds: null };
  const place = { machine: { env: deps.env, home: deps.home, session, port, root, path }, bun: findBun(deps.home, path, deps.exists) };
  return { ...service, ...(release === null ? sourceProgram(place, deps.exists) : releaseProgram(place, release)) };
}

/** Where a terminal program runs: everything it is built from but the release, and the machine's bun, or null when it has none. */
type TerminalPlace = Readonly<{ machine: Readonly<{ env: Env; home: string; session: string; port: number; root: string; path: string }>; bun: string | null }>;

/** The program of a plugin with a prebuilt release, at `place`: the copy of `release` under the agent-org home, which `prepareUnit` makes. */
function releaseProgram(place: TerminalPlace, release: PluginRelease) {
  const { machine, bun } = place;
  return { ...terminalProgram({ ...machine, bun, release: stagedReleaseDirectory(machine.env, machine.home, release.name), launcher: release.launcher }), release };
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
 * The unit names the host file and no secret: the board reads the tracker key from where the host file says.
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

/** The first `herdr` in `path` that exists: a unit's `ExecStart` is an absolute path, and a service gets no login shell's PATH to find it by. Null when there is none.
 * @param path the `PATH` to search
 * @param exists whether a path exists
 */
function herdrBinary(path: string, exists: (path: string) => boolean): string | null {
  return path.split(":").map((dir) => join(dir, "herdr")).find((candidate) => exists(candidate)) ?? null;
}

/** The channel `auto-update` follows: `main` when `<home>/update-channel` says so, `release` otherwise.
 * @param deps the machine
 */
export function updateChannel(deps: Pick<ServiceDeps, "env" | "home" | "read">): UpdateChannel {
  return deps.read(updateChannelPath(deps.env, deps.home))?.trim() === "main" ? "main" : "release";
}
