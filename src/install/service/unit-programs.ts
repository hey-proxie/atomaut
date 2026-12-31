// @ts-check
/** What each service runs, as a program: its command line, environment and folder, which a unit file is then written from. */
import { join } from "node:path";

import { hostGhConfigDirectory } from "../github-account/gh-config-directory.ts";
import { TOOL_HERDR_VERSION } from "../herdr/herdr-install.ts";
import { stableNode } from "../listener/stable-node.ts";
import { agentOrgHome, hostFilePath } from "../paths.ts";
import type { Environment } from "../paths.types.ts";
import { findBun } from "../programs/bun.ts";
import { herdrConfigDirectory, pluginRoot, terminalProgram, terminalTarget } from "../terminal.ts";
import type { PluginRelease } from "../terminal-holder/index.types.ts";
import { missingSourceBuild, pluginRelease, stagedReleaseDirectory } from "../terminal-holder/terminal-release.ts";
import { UPDATE_INTERVAL_SECONDS } from "../tool-copy/tool-versions.ts";
import { herdrSessionOfHost, hostJson } from "./host-file-reads.ts";
import type { PathCheck, Program, ServiceDependencies, UpdateChannel } from "./index.types.ts";
import { ServiceRefusalError } from "./service-refusal.ts";
import type { ServiceName } from "./service-types.ts";
import type { TerminalPlace } from "./unit-programs.types.ts";

/** Service name -> the `atomaut` command it runs, and the arguments after it. */
export const SERVICE_COMMANDS = Object.freeze({
  instance: Object.freeze({ command: "ticket:serve", args: Object.freeze(["--no-open"]) }),
  ui: Object.freeze({ command: "ticket:ui", args: Object.freeze(["--no-open"]) }),
  watchdog: Object.freeze({ command: "ticket:watchdog", args: Object.freeze([] as string[])}),
});

/** How often the `watchdog` service runs `atomaut ticket:watchdog` (A11-363): the longest a stall goes unseen is a minute past its limit. */
export const WATCHDOG_INTERVAL_SECONDS = 60;

/** The file that names the channel `auto-update` follows; absent or anything else is `release`.
 * @param environment the environment, which may name the agent-org home
 * @param home the person's home folder, which the agent-org home is under when the environment names none
 */
export const updateChannelPath = (environment: Environment, home: string) => join(agentOrgHome(environment, home), "update-channel");

/**
 * The PATH a service runs with: the caller's, without a relative or empty entry and without a project's `node_modules/.bin`, which `pnpm run` and `pnpm exec`
 * put first and which would then answer for `git`, `gh` and `claude` in every run.
 * @param path the PATH the caller has, which may be unset
 */
export const servicePath = (path = "") =>
  path.split(":").filter((directory) => directory.startsWith("/") && !/\/node_modules\/\.bin\/?$/.test(directory)).join(":") || "/usr/local/bin:/usr/bin:/bin";

/** What `name` runs. PURE over `dependencies`, but for the real path of a terminal's release. REFUSES a service the command table lacks, and a terminal with no plugin installed, or with neither a release nor bun. */
export function programFor(name: ServiceName, dependencies: ServiceDependencies): Program {
  if (name === "herdr") return herdrProgram(dependencies);
  if (name === "instance" || name === "ui") return commandProgram(name, dependencies);
  if (name === "auto-update") return autoUpdateProgram(dependencies);
  if (name === "watchdog") return watchdogProgram(dependencies);
  if (name === "listener") return listenerProgram(dependencies);
  return terminalServiceProgram(dependencies);
}

/**
 * The herdr server over `dependencies`. The workers' panes inherit its environment (they inherited the instance's), and its working directory is the home: a version folder can be pruned under a server that sat in it.
 * @param dependencies the machine
 */
function herdrProgram(dependencies: ServiceDependencies): Program {
  const herdr = herdrBinary(servicePath(dependencies.env.PATH), dependencies.exists);
  if (herdr === null) throw new ServiceRefusalError(`the herdr service runs \`herdr\`, and this machine has none on PATH. Run \`atomaut onboard\`, which installs herdr ${TOOL_HERDR_VERSION}, then start the herdr service again.`);
  const session = herdrSessionOfHost(dependencies);
  return { description: `herdr server for the ${session} herdr session (the workers' terminals)`, argv: [herdr, "--session", session, "server"], environment: toolEnvironment(dependencies),
    workingDirectory: agentOrgHome(dependencies.env, dependencies.home), tool: false, everySeconds: null };
}

/**
 * The `atomaut` command the service `name` runs, over `dependencies`. A command the table lacks is refused by name, so a checkout older than the split says so and starts nothing.
 * @param name the service
 * @param dependencies the machine
 */
function commandProgram(name: "instance" | "ui", dependencies: ServiceDependencies): Program {
  const { command, args } = SERVICE_COMMANDS[name];
  if (!Object.hasOwn(dependencies.commands, command)) {
    throw new ServiceRefusalError(`the ${name} service runs \`atomaut ${command}\`, which this version of atomaut does not have. Run \`atomaut update\` for a version that does.`);
  }
  return { description: `atomaut ${name} service (atomaut ${command})`, argv: toolArgv(dependencies, [command, ...args]), environment: toolEnvironment(dependencies), workingDirectory: dependencies.toolRoot, tool: true, everySeconds: null };
}

/**
 * On a ticket-mode machine nothing else moves the tool, so without this a merged fix never reached the running instance.
 * @param dependencies the machine
 */
function autoUpdateProgram(dependencies: ServiceDependencies): Program {
  if (!Object.hasOwn(dependencies.commands, "update")) throw new ServiceRefusalError("the auto-update service runs `atomaut update`, which this version of atomaut does not have");
  const channel = updateChannel(dependencies);
  return {
    description: `atomaut auto-update: atomaut update${channel === "main" ? " --channel main" : ""}, every ten minutes`,
    argv: toolArgv(dependencies, ["update", ...(channel === "main" ? ["--channel", "main"] : [])]),
    environment: toolEnvironment(dependencies), workingDirectory: dependencies.toolRoot, tool: true, everySeconds: UPDATE_INTERVAL_SECONDS,
  };
}

function watchdogProgram(dependencies: ServiceDependencies): Program {
  const { command } = SERVICE_COMMANDS.watchdog;
  if (!Object.hasOwn(dependencies.commands, command)) throw new ServiceRefusalError(`the watchdog service runs \`atomaut ${command}\`, which this version of atomaut does not have. Run \`atomaut update\` for a version that does.`);
  return { description: "atomaut watchdog: atomaut ticket:watchdog, every minute, restarts the instance when it is stalled", argv: toolArgv(dependencies, [command]), environment: toolEnvironment(dependencies),
    workingDirectory: dependencies.toolRoot, tool: true, everySeconds: WATCHDOG_INTERVAL_SECONDS };
}

/**
 * The voice listener over `dependencies`: `messaging:listen`, run by node itself so that node is the program macOS gives the microphone to, and no shell or wrapper stands between launchd and it. A refusal of it
 * is not restarted, as no tool daemon's is (`launchdUnit`). It is started by `atomaut start listener`, or by `atomaut plugin` as it turns messaging on (HEY-374), and never by onboard: an
 * always-on microphone is switched on on purpose. REFUSES a machine that is not a Mac (on Linux the `chairman-listen` host unit is the listener, and a second one would fight it for the lock), and a tool with no `messaging:listen`.
 * @param dependencies the machine
 */
function listenerProgram(dependencies: ServiceDependencies): Program {
  if (dependencies.platform !== "darwin") throw new ServiceRefusalError("the listener service runs on macOS; on Linux the chairman-listen host unit runs `messaging:listen`");
  const command = "messaging:listen";
  if (!Object.hasOwn(dependencies.commands, command)) throw new ServiceRefusalError(`the listener service runs \`atomaut ${command}\`, which this version of atomaut does not have. Run \`atomaut update\` for a version that does.`);
  return { description: `atomaut listener service (atomaut ${command}): the voice microphone loop`, argv: toolArgv({ ...dependencies, node: stableNode(dependencies.node, dependencies.exists) }, [command]),
    environment: toolEnvironment(dependencies), workingDirectory: dependencies.toolRoot, tool: true, everySeconds: null };
}

/**
 * The terminal runs herdr web ui against ticket mode's herdr session (`terminal.ts`), so the board can link each run to its live worker.
 * @param dependencies the machine
 */
function terminalServiceProgram(dependencies: ServiceDependencies): Program {
  const pluginsFile = join(herdrConfigDirectory(dependencies.env, dependencies.home), "plugins.json");
  const root = pluginRoot(dependencies.read(pluginsFile));
  if (root === null) throw new ServiceRefusalError(`the terminal service runs herdr web ui, which herdr has not installed. Run \`atomaut onboard\`, which installs it at its newest release tag.`);
  const path = servicePath(dependencies.env.PATH);
  const release = pluginRelease(root, dependencies);
  const { session, port } = terminalTarget(hostJson(dependencies));
  const service = { description: `herdr web terminal for the ${session} herdr session, on 127.0.0.1:${port}`, tool: false, everySeconds: null };
  const place = { machine: { env: dependencies.env, home: dependencies.home, session, port, root, path }, bun: findBun(dependencies.home, path, dependencies.exists) };
  return { ...service, ...(release === null ? sourceProgram(place, dependencies.exists) : releaseProgram(place, release)) };
}


/** The program of a plugin with a prebuilt release, at `place`: the copy of `release` under the agent-org home, which `prepareUnit` makes. */
function releaseProgram(place: TerminalPlace, release: PluginRelease) {
  const { machine, bun } = place;
  return { ...terminalProgram({ ...machine, bun, release: stagedReleaseDirectory(machine.env, machine.home, release.name), launcher: release.launcher }), release };
}

/**
 * The program of a plugin with no release, at `place`, built from its source: with no build either, asked of `isPresent`, it has nothing to run. REFUSES a machine with no bun.
 * @param place the machine and the plugin's root
 * @param isPresent whether a path exists
 */
function sourceProgram(place: TerminalPlace, isPresent: PathCheck) {
  const { machine, bun } = place;
  if (bun === null) throw new ServiceRefusalError("the terminal service runs on bun, and this machine has none in ~/.bun/bin or on PATH. Run `atomaut onboard`, which installs it.");
  const program = terminalProgram({ ...machine, bun });
  if (missingSourceBuild(machine.root, isPresent).length === 0) return program;
  return { ...program, unrunnable: `herdr web ui at ${machine.root} has no prebuilt release and no build, so the terminal service has nothing to run. Run \`atomaut doctor --fix\`` };
}

/**
 * The command line that runs `atomaut` with `arguments_`, on the node and the tool checkout `dependencies` names.
 * @param dependencies the machine
 * @param arguments_ the arguments after `atomaut`
 */
function toolArgv(dependencies: ServiceDependencies, arguments_: readonly string[]): string[] {
  return [dependencies.node, join(dependencies.toolRoot, "src", "bin.ts"), ...arguments_];
}

/**
 * The environment a service that runs for `dependencies` is given. `gh` is the workers' account the host file declares, else the one the person who started it named: an org host's `gh` wrapper refuses a
 * call that names none, and a service has no workspace id for it to route by. `herdr`, `claude`, `gh` and `git` are found on the PATH of the person who started it: a service gets no login shell's.
 * The unit names the host file and no secret: the board reads the tracker key from where the host file says.
 * @param dependencies the machine
 */
function toolEnvironment(dependencies: ServiceDependencies): Record<string, string> {
  const host = hostFilePath(dependencies.env, dependencies.home, dependencies.read);
  const gh = hostGhConfigDirectory(dependencies.read(host)) ?? (dependencies.env.GH_CONFIG_DIR || null);
  return {
    ATOMAUT_HOST: host,
    ATOMAUT_HOME: agentOrgHome(dependencies.env, dependencies.home),
    ...(gh !== null && { GH_CONFIG_DIR: gh }),
    PATH: servicePath(dependencies.env.PATH),
  };
}

/** The first `herdr` in `path` that exists: a unit's `ExecStart` is an absolute path, and a service gets no login shell's PATH to find it by. Null when there is none.
 * @param path the `PATH` to search
 * @param isPresent whether a path exists
 */
function herdrBinary(path: string, isPresent: PathCheck): string | null {
  return path.split(":").map((directory) => join(directory, "herdr")).find((candidate) => isPresent(candidate)) ?? null;
}

/** The channel `auto-update` follows: `main` when `<home>/update-channel` says so, `release` otherwise.
 * @param dependencies the machine
 */
export function updateChannel(dependencies: Pick<ServiceDependencies, "env" | "home" | "read">): UpdateChannel {
  return dependencies.read(updateChannelPath(dependencies.env, dependencies.home))?.trim() === "main" ? "main" : "release";
}
