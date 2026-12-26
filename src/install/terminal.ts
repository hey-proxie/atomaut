// @ts-check
/**
 * module: the web terminal ticket mode links each run to -- herdr web ui, serving the `tickets.herdrSession` herdr session on 127.0.0.1
 *
 * THE BOARD LINKS A RUN TO ITS LIVE WORKER ONLY WHEN `tickets.terminal` IS SET AND SOMETHING SERVES IT (A11-66). Until this module, a person did
 * that by hand: install bun, `herdr plugin install devswha/herdr-web-ui`, write a unit that runs the plugin's supervisor against the tickets session,
 * and write `tickets.terminal`. On the agents host, on 2026-10-17, that took one unit and one wrong variable: the plugin reads `HERDR_SOCKET`, and a
 * unit that set only `HERDR_SOCKET_PATH` attached to herdr's DEFAULT session, failed its own health check and restarted in a loop. So the variable is
 * named here once, and a test pins it.
 *
 * One service per machine, for the one session ticket mode runs in, on loopback only: another machine's board reaches it through the SSH tunnel
 * `ticket:ui` already opens (docs/guide/other-machines.md, "Connect a second machine over SSH"). The plugin's state and config directories carry the session's name, so
 * they never share a file with a web ui a person runs for herdr's default session.
 *
 * PURE: what is installed is read by the caller and passed in.
 */
import { isAbsolute, join } from "node:path";
import type { Environment } from "./paths.types.ts";
import type { TerminalFromSource, TerminalOptions, TerminalProgram, TerminalTarget } from "./terminal.types.ts";
import { DEFAULT_HERDR_SESSION, HERDR_SESSION_NAME } from "../seat/seat-session.ts";
import { pluginEntries } from "./herdr/herdr-plugins.ts";
import { resolveKnownProviders } from "../ticket-mode/providers/providers.ts";

/** The plugin, as `herdr plugin install` takes it: its GitHub repository. `plugins.json` is read by that source, never by the manifest id, which a release can rename (A11-287). */
export const TERMINAL_PLUGIN = "devswha/herdr-web-ui";
export const DEFAULT_TERMINAL_PORT = 7318;

/**
 * The socket of the herdr session `session`: `<herdr>/sessions/<session>/herdr.sock`.
 * @param environment The process environment, where `XDG_CONFIG_HOME` is read.
 * @param home The user's home directory.
 * @param session The herdr session's name.
 */
export const herdrSocket = (environment: Environment, home: string, session: string) => join(herdrConfigDirectory(environment, home), "sessions", session, "herdr.sock");

/**
 * herdr's own directory: `$XDG_CONFIG_HOME/herdr` when that is absolute, `~/.config/herdr` otherwise, on macOS as on Linux.
 * @param environment The process environment, where `XDG_CONFIG_HOME` is read.
 * @param home The user's home directory.
 */
export function herdrConfigDirectory(environment: Environment, home: string): string {
  const xdg = environment.XDG_CONFIG_HOME;
  return join(xdg !== undefined && isAbsolute(xdg) ? xdg : join(home, ".config"), "herdr");
}

/**
 * The plugin's installed directory, from the text of herdr's `plugins.json`: the root of the current copy of `TERMINAL_PLUGIN` (the newest release when a renamed id left two), or null when it is
 * not installed or the file is not herdr's.
 * @param pluginsJson The text of herdr's `plugins.json`, or null when there is none.
 */
export const pluginRoot = (pluginsJson: string | null): string | null => pluginEntries(pluginsJson, TERMINAL_PLUGIN)?.current.root ?? null;

/** The `tickets.terminal` onboard writes for a terminal service on `port`. */
export const terminalAddress = (port: number) => `http://127.0.0.1:${port}/?ws={workspace}&pane={pane}&view=terminal`;

/**
 * The port of the worker terminal this machine serves, as its service listens on it, or null when another machine serves the address `terminal`
 * names. That is `tickets.terminal`'s loopback port, or, when the address is this machine's own tailnet name (`tailnetName`, read while the board is
 * on the tailnet), the default port the service is started on, as `terminalTarget` reads it. PURE.
 */
export function localTerminalPort(terminal: string | null, tailnetName: string | null): number | null {
  const port = loopbackPort(terminal);
  if (port !== null) return port;
  if (terminal === null || tailnetName === null) return null;
  return defaultPortOnTailnet(terminal, tailnetName);
}

function defaultPortOnTailnet(terminal: string, tailnetName: string): number | null {
  try {
    return new URL(terminal.replaceAll(/\{[a-z]+\}/g, "x")).hostname === tailnetName ? DEFAULT_TERMINAL_PORT : null;
  } catch {
    return null;
  }
}

/**
 * The port of a `tickets.terminal` on this machine's loopback, or null for one served anywhere else (or not a web address at all).
 * @param template The value of `tickets.terminal`, of any type.
 */
export function loopbackPort(template: unknown): number | null {
  if (typeof template !== "string") return null;
  const match = /^http:\/\/(?:127\.0\.0\.1|localhost):(\d+)(?:[/?]|$)/.exec(template.replaceAll(/\{[a-z]+\}/g, "x"));
  return match ? Number(match[1]) : null;
}

/**
 * `tickets.terminal` as the board hands it to the page. Served on the tailnet, a stored address on this machine's loopback, or none, is replaced by
 * the tailnet's address, and another machine's address is kept. The stored value itself stays as it is: `terminalTarget` reads the port from it.
 * @param stored The `tickets.terminal` stored in the host file, or null.
 * @param tailnetAddress The address of the terminal on the tailnet, or null when the board is not on it.
 */
export function effectiveTerminal(stored: string | null, tailnetAddress: string | null): string | null {
  const isKeepStored = tailnetAddress === null || (stored !== null && loopbackPort(stored) === null);
  if (isKeepStored) return stored;
  return tailnetAddress;
}

/**
 * The session and port the terminal service serves, from the host file's JSON: `tickets.herdrSession`, and the port `tickets.terminal` names.
 * @param host The host file's JSON, parsed.
 */
export function terminalTarget(host: unknown): TerminalTarget {
  const tickets = typeof host === "object" && host !== null && !Array.isArray(host) ? (host as Record<string, unknown>).tickets : undefined;
  const block = typeof tickets === "object" && tickets !== null && !Array.isArray(tickets) ? (tickets as Record<string, unknown>) : {};
  const session = typeof block.herdrSession === "string" && HERDR_SESSION_NAME.test(block.herdrSession) ? block.herdrSession : DEFAULT_HERDR_SESSION;
  return { session, port: loopbackPort(exposureTerminal(host)) ?? DEFAULT_TERMINAL_PORT };
}

/**
 * The terminal address the host file names, where the exposure block holds it (A11-144) or the old `tickets.terminal` still does; undefined when neither can be read.
 * @param host The host file's JSON, parsed.
 */
function exposureTerminal(host: unknown): unknown {
  try {
    return resolveKnownProviders(host).blocks.exposure.settings.terminal?.value;
  } catch {
    return undefined;
  }
}

/**
 * The directory herdr web ui keeps its settings in for `session`: `HERDR_PLUGIN_CONFIG_DIR`, where its token and `pair` read them.
 * @param home The user's home directory.
 * @param session The herdr session's name.
 */
export const pluginConfigDirectory = (home: string, session: string) => join(home, ".config", `herdr-web-ui-${session}`);

/** How a person pairs a new device, for the board and for the worker terminal: `onboard`'s last message, `doctor`'s `pairing` check and docs/guide/ticket-mode.md say it. */
export const PAIRING_STEPS = "to pair a new device, run `atomaut ticket:pair` for the board, and `atomaut ticket:pair --terminal` for the worker terminal; with `tickets.serve` set, `atomaut ticket:pair` prints both codes";

/** Whether `options` are those of a plugin with no release, which runs from its source. */
const hasNoRelease = (options: TerminalOptions): options is Extract<TerminalOptions, TerminalFromSource> => options.release === undefined || options.release === null;

/**
 * The plugin's own `pair` command, run under the terminal service's environment, so the plugin reads the same directories, token and port the
 * service runs with and no path is typed (A11-93). A release has no `node_modules` to run `scripts/plugin.ts` with, and its server holds that script as its `plugin` entry. PURE: its environment is
 * `terminalProgram`'s, so the two cannot drift.
 * @param options What the terminal's program is built from.
 */
export function terminalPairProgram(options: TerminalOptions): TerminalProgram {
  const { environment, workingDirectory } = terminalProgram(options);
  const argv = hasNoRelease(options) ? [options.bun, join(options.root, "scripts", "plugin.ts"), "pair"] : [join(options.release, "ovis-server"), "plugin", "pair"];
  return { argv, workingDirectory, environment };
}

/**
 * What the terminal service runs, on loopback, attached to `session`'s socket: the prebuilt release under its launcher, or as its own supervisor where it has none; for a plugin with no release, its
 * supervisor under bun. PURE.
 * @param options What the terminal's program is built from.
 */
export function terminalProgram(options: TerminalOptions): TerminalProgram {
  const environment = terminalEnvironment(options);
  if (hasNoRelease(options)) return { argv: [options.bun, join(options.root, "server", "supervisor.ts")], workingDirectory: options.root, environment };
  const server = join(options.release, "ovis-server");
  const argv = options.launcher ? [join(options.release, "bin", "ovis-launcher"), server, "launch-plan"] : [server, "supervisor"];
  return { argv, workingDirectory: options.release, environment };
}

/**
 * The environment of the terminal's program, from `environment`, `home`, `session`, `port`, `root`, `path`, `release` and `bun` (`TerminalOptions`). `HERDR_SOCKET` is the name the plugin reads: with
 * `HERDR_SOCKET_PATH` alone it attaches to herdr's default session. A release is given its folder as both `HERDR_PLUGIN_ROOT` and `OVIS_SOURCE_ROOT`, which its launch plan reads as a plugin's checkout,
 * and `OVIS_PLUGIN_CHECKOUT` says, as the plugin's own launcher does, that herdr updates this server, so its page does not offer to. The supervisor starts its own children with `bun`, so bun's directory
 * is first on `PATH`.
 * @param environment the variables the program is given
 * @param environment.env the variables the program reads its home from
 * @param environment.home the home folder
 * @param environment.session the herdr session
 * @param environment.port the port the terminal serves
 * @param environment.root the plugin's installed folder
 * @param environment.path the search path
 * @param environment.release the prebuilt release, when there is one
 * @param environment.bun the bun the program runs under
 */
function terminalEnvironment({ env: environment, home, session, port, root, path, release, bun }: TerminalOptions): Record<string, string> {
  return {
    PORT: String(port),
    HOST: "127.0.0.1",
    HERDR_SOCKET: herdrSocket(environment, home, session),
    HERDR_PLUGIN_ROOT: release || root,
    ...(release ? { HERDR_SOCKET_PATH: herdrSocket(environment, home, session), OVIS_SOURCE_ROOT: release, OVIS_PLUGIN_CHECKOUT: root } : {}),
    ...pluginDirectoryVariables(home, session),
    HERDR_WEB_TELEMETRY: "0",
    PATH: bun === null ? path : withBunFirst(bun, path),
  };
}

function pluginDirectoryVariables(home: string, session: string): Record<string, string> {
  return {
    HERDR_PLUGIN_STATE_DIR: join(home, ".local", "state", `herdr-web-ui-${session}`),
    HERDR_PLUGIN_CONFIG_DIR: pluginConfigDirectory(home, session),
  };
}

function withBunFirst(bun: string, path: string): string {
  const bunDirectory = bun.slice(0, bun.lastIndexOf("/"));
  return path.split(":").includes(bunDirectory) ? path : `${bunDirectory}:${path}`;
}
