#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: ticket:pair -- print the codes that pair a new device: one for the board page (`ticket:ui`), one for the worker terminal (herdr web ui), or both (A11-93). `--board` prints the board's only, `--terminal` the terminal's only.
/**
 * Pairing reads no tracker key, so the entry point activates only the exposure plugin.
 */
import { spawn } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { refuseUnknownFlags } from "../lib/cli-flags.ts";
import { findBun } from "../install/programs/bun.ts";
import { isWholeRelease, pluginRelease, stagedReleaseDirectory } from "../install/terminal-holder/terminal-release.ts";
import { readOrNull } from "../install/paths.ts";
import { servicePath } from "../install/service.ts";
import { herdrConfigDirectory, localTerminalPort, pluginRoot, terminalPairProgram } from "../install/terminal.ts";
import type { TerminalProgram } from "../install/terminal.types.ts";
import { boardKeyPath, readBoardKey } from "./remote-access/board-key.ts";
import { activatePlugins, realPluginDependencies } from "../plugins/active.ts";
import type { Exposure } from "../plugins/contracts/exposure.types.ts";
import { defaultCatalog } from "../plugins/registry.ts";
import { readTicketSettings } from "./settings/settings.ts";
import { gateHelpers } from "../plugins/reviewing-gate.ts";
import type { PluginRelease } from "../install/terminal-holder/index.types.ts";
import type { Exposed, ExposedReader, PairDependencies, PairingCode, PairMode, TerminalCodeOptions, TerminalDependencies, TextWriter, UnservedStatusOptions } from "./pair-command.types.ts";
import type { TicketSettings } from "./settings/index.types.ts";

/** How long a terminal pairing code lasts, as herdr web ui's `pair` says: ten minutes, for one device. */
const TERMINAL_MINUTES = 10;

async function runFromCommandLine(): Promise<void> {
  const mode = commandLineMode();
  try {
    process.exit(await runPairFromCli(mode));
  } catch (error) {
    process.stderr.write(`ticket:pair: ${String((error as Error)?.message ?? error)}\n`);
    process.exit(1);
  }
}

async function runPairFromCli(mode: PairMode): Promise<number> {
  const settings = readTicketSettings();
  const active = await activatePlugins(settings.providers, defaultCatalog(), { deps: realPluginDependencies({ reviewing: gateHelpers(), env: process.env, stateDir: settings.stateDir, pick: settings.pick, clones: settings.clones }), blocks: ["exposure"] });
  return runPair(mode, settings, defaultPairDependencies(settings, active.exposure()));
}

/**
 * Prints the codes `mode` names, and returns the exit status. A board code that cannot be had is said and does not stop the terminal's; a
 * terminal that cannot pair exits 1 with the fix, after the board's code is printed. With no flag, the terminal's code is printed only when
 * the terminal is served for this instance (the exposure serves it, and `tickets.terminal` is on this machine's loopback or its own name).
 * A plain board says nothing about a terminal it does not serve.
 * @param mode which codes to print: the board's, the terminal's or both
 * @param settings the ticket settings, with the board's port and the terminal's address
 * @param dependencies what the command reads and runs, and where it writes
 */
export async function runPair(mode: PairMode, settings: TicketSettings, dependencies: PairDependencies): Promise<number> {
  const status = mode === "terminal" ? 0 : await boardCodeStatus(settings, dependencies);
  if (mode === "board") return status;
  const exposed = await dependencies.exposed();
  const port = localTerminalPort(settings.terminal, exposed.name);
  if (port === null) return unservedStatus({ mode, settings, exposed, dependencies, status });
  if (mode === "both" && exposed.ports === null) return status;
  return terminalCodeStatus({ port, settings, exposed, dependencies, status });
}

async function boardCodeStatus(settings: TicketSettings, dependencies: PairDependencies): Promise<number> {
  try {
    await printBoardCode(settings, dependencies);
    return 0;
  } catch (error) {
    dependencies.err(`ticket:pair: ${String((error as Error)?.message ?? error)}\n`);
    return 1;
  }
}

async function printBoardCode(settings: TicketSettings, dependencies: PairDependencies): Promise<void> {
  const { code, minutes } = await dependencies.board();
  dependencies.out(`${code}\n  type it into http://127.0.0.1:${settings.uiPort}/ within ${minutes} minutes. It works once.\n`);
}

function unservedStatus({ mode, settings, exposed, dependencies, status }: UnservedStatusOptions): number {
  const why = unservedTerminal(settings, exposed);
  if (mode === "terminal") return refusedPair(dependencies, String(why));
  if (why !== null && settings.terminal !== null && exposed.ports !== null) dependencies.out(`${why}\n`);
  return status;
}

async function terminalCodeStatus({ port, settings, exposed, dependencies, status }: TerminalCodeOptions): Promise<number> {
  const program = terminalPair(settings, port, dependencies.terminal());
  if (typeof program === "string") return refusedPair(dependencies, program);
  if ((await dependencies.run(program)) !== 0) return refusedPair(dependencies, "the worker terminal gave no pairing code: start it with `atomaut start terminal`, then run `atomaut ticket:pair --terminal` again");
  dependencies.out(`  open ${terminalPage(port, exposed)} within ${TERMINAL_MINUTES} minutes, and enter the code there. It works once.\n`);
  return status;
}

/**
 * Says through `dependencies` why no code is printed, and answers the status the command then ends with.
 * @param dependencies the dependencies the message is written through
 * @param why the reason no code is printed
 */
function refusedPair(dependencies: PairDependencies, why: string): number {
  dependencies.err(`ticket:pair: ${why}\n`);
  return 1;
}

/**
 * The address a person opens to pair the terminal: the exposure's when it serves the terminal under a name, else this machine's loopback address.
 * @param port the terminal's port on this machine
 * @param exposed what the exposure says of this board
 */
function terminalPage(port: number, exposed: Exposed): string {
  const served = exposed.ports === null || exposed.name === null ? null : exposed.terminal(exposed.ports.terminal);
  return served === null ? `http://127.0.0.1:${port}/` : `${served.split("?", 1)[0]}`;
}

/**
 * The plugin's `pair` for this machine's terminal on `port`, as the terminal service would run it, or the reason it cannot be run. PURE over `dependencies`, but for the real path of the release.
 * The terminal's code is the plugin's own: its `pair` runs under the terminal service's environment, so it reads the directories, token and port the service runs with.
 * @param settings the ticket settings, with the session the terminal runs in
 * @param port the terminal's port on this machine
 * @param dependencies what this machine offers to read: its environment, home directory and files
 */
export function terminalPair(settings: TicketSettings, port: number, dependencies: TerminalDependencies): TerminalProgram | string {
  const pluginsFile = join(herdrConfigDirectory(dependencies.env, dependencies.home), "plugins.json");
  const root = pluginRoot(dependencies.read(pluginsFile));
  if (root === null) return "herdr web ui is not installed: run `atomaut onboard`, which installs it";
  const path = servicePath(dependencies.env.PATH);
  const bun = findBun(dependencies.home, path, dependencies.exists);
  const machine = { env: dependencies.env, home: dependencies.home, session: settings.herdrSession, port, root, path };
  const release = pluginRelease(root, dependencies);
  if (release !== null) return terminalPairProgram({ ...machine, bun, release: servedRelease(release, dependencies), launcher: release.launcher });
  if (bun === null) return "bun is not installed: run `atomaut onboard`, which installs it";
  return terminalPairProgram({ ...machine, bun });
}

/**
 * The folder the terminal runs `release` from, found with `dependencies`: its copy when the service has made it, else the plugin's own. Pairing copies nothing.
 * @param release the plugin's release
 * @param dependencies what this machine offers to read: its environment, home directory and files
 */
function servedRelease(release: PluginRelease, dependencies: TerminalDependencies): string {
  const staged = stagedReleaseDirectory(dependencies.env, dependencies.home, release.name);
  return isWholeRelease(staged, dependencies.exists) ? staged : release.directory;
}

/**
 * Why this machine has no terminal on `port` to pair: `tickets.terminal` is not set, is another machine's, or cannot be told apart from this
 * machine's because the exposure cannot name it. Null when there is no terminal to say anything about. PURE.
 * @param settings the ticket settings, with `tickets.terminal`
 * @param exposed what the exposure says of this board
 */
export function unservedTerminal(settings: TicketSettings, exposed: Exposed): string | null {
  if (settings.terminal === null) return "tickets.terminal is not set, so this machine serves no worker terminal: run `atomaut onboard`";
  if (exposed.ports !== null && exposed.name === null) {
    return `tickets.terminal is ${settings.terminal}, and this machine's name cannot be read from the exposure, so it cannot tell whether that terminal is its own: fix the exposure (\`atomaut doctor\` says what), then run \`atomaut ticket:pair\` again`;
  }
  return `tickets.terminal is ${settings.terminal}, which another machine serves: run \`atomaut ticket:pair --terminal\` there`;
}

/**
 * The real dependencies: this process's environment and home, the plugin run with its output on this terminal, and the exposure's say.
 * @param settings the ticket settings the board code is asked of
 * @param exposure the active exposure plugin
 */
export function defaultPairDependencies(settings: TicketSettings, exposure: Exposure): PairDependencies {
  return {
    board: () => pairingCode(settings),
    terminal: thisTerminalDependencies,
    run: (program) => runOnThisTerminal(program),
    exposed: exposedBy(exposure),
    out: (text) => process.stdout.write(text),
    err: (text) => process.stderr.write(text),
  };
}

function thisTerminalDependencies(): TerminalDependencies {
  return { env: process.env, home: homedir(), read: readOrNull, exists: existsSync };
}

/**
 * Runs `program` with its output on this terminal, and answers its exit status once it has exited: 1 when a signal ended it, and 1 when it
 * could not start, which is said on `err`. The spawn is async (A11-433), so the event loop of whatever process awaits it keeps turning while the plugin runs.
 * @param program the program to run, with its arguments, working directory and environment
 * @param reportError where a program that cannot start is said
 */
export function runOnThisTerminal(program: TerminalProgram, reportError: TextWriter = (text) => process.stderr.write(text)): Promise<number> {
  const [file, ...commandArguments] = program.argv;
  return new Promise((resolve) => {
    const child = spawn(file, commandArguments, { cwd: program.workingDirectory, env: { ...process.env, ...program.environment }, stdio: "inherit" });
    child.once("error", (error) => {
      reportError(`ticket:pair: ${error.message}\n`);
      resolve(1);
    });
    // eslint-disable-next-line unicorn/prefer-default-parameters -- close passes null when a signal ended the program, which a default parameter would not turn into 1
    child.once("close", (status) => resolve(status ?? 1));
  });
}

/**
 * What the exposure says of this board: it names a machine only when it serves a port, so a loopback-only exposure is never asked.
 * @param exposure the active exposure plugin
 */
export function exposedBy(exposure: Exposure): ExposedReader {
  return async () => {
    const ports = exposure.ports();
    const name = ports === null ? null : await exposure.machineName();
    return { ports, name, terminal: (port) => (name === null ? null : exposure.terminal({ name, port })) };
  };
}

/**
 * A new pairing code from the page's service `settings` names. REFUSES when it is not running, or does not take this machine's key. The board key stays in its file.
 * @param settings the ticket settings, with the board's port and state directory
 * @param request the fetch that asks the page's service for the code
 */
export async function pairingCode(settings: TicketSettings, request: typeof fetch = fetch): Promise<PairingCode> {
  const key = readBoardKey(boardKeyPath(settings.stateDir));
  const response = await askPairCode(settings, key, request);
  if (!response.ok) throw new Error(`the server on 127.0.0.1:${settings.uiPort} refused (${response.status}): it may be another machine's, or an older atomaut's`);
  return await response.json() as PairingCode;
}

async function askPairCode(settings: TicketSettings, key: string, request: typeof fetch): Promise<Response> {
  const url = `http://127.0.0.1:${settings.uiPort}/api/pair-code`;
  try {
    return await request(url, { method: "POST", headers: { "x-ticket-token": key } });
  } catch {
    throw new Error(`no board page answers on 127.0.0.1:${settings.uiPort}: start it with atomaut ticket:ui`);
  }
}

/** The mode the command line names, or an exit for the flags it cannot take. */
function commandLineMode(): PairMode {
  refuseUnknownFlags(["--board", "--terminal"], { entry: import.meta.url, command: "atomaut ticket:pair" });
  if (process.argv.includes("--board") && process.argv.includes("--terminal")) {
    process.stderr.write("ticket:pair: name --board or --terminal, not both: with neither, both codes are printed\n");
    process.exit(1);
  }
  return process.argv.includes("--board") ? "board" : (process.argv.includes("--terminal") ? "terminal" : "both");
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) {
  await runFromCommandLine();
}
