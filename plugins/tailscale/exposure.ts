// @ts-check
/**
 * What this plugin serves for the board never opens a port to the internet, except a path a caller asks for with `funnel: true` (the event receiver's, contract 1.1). Imports core's types only (ADR 0001).
 */
import type { Address, Exposure, PortState, ServedPorts, ServeOptions, ServeResult } from "../../src/plugins/contracts/exposure.types.ts";
import type { PluginSettings } from "../../src/plugins/manifest.types.ts";
import type { PluginDeps } from "../../src/plugins/manifest.types.ts";
import {
  cachedTailnetName, noName, notRunning, parseServeStatus, parseStatus, pathState, portState, refused, removeArgv, serveArgv, serveStatusArgv,
  statusArgv, TAILNET_PORT_DEFAULTS, TAILSCALE_MISSING, TAILSCALE_MS, tailnetHosts, tailnetOrigins, tailnetTerminal, type ServeStatus, type TailscaleResult, type TailscaleRun,
} from "./tailnet.ts";

const SERVE_PORTS_SHAPE = "must be { \"ui\": <port>, \"terminal\": <port> }, each optional, each a port from 1 to 65535";
const BLOCK = "tickets.providers.exposure";

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * The person whose `tailscale` the serve steps need as the operator.
 * @param env the environment the plugin is given
 */
const userOf = (env: PluginDeps["env"]): string => env.USER ?? env.LOGNAME ?? "<user>";

/**
 * The Tailscale exposure: `settings` are the block's, and `deps` give it `exec` and the environment. REFUSES a `tailnetPorts` of the wrong shape, by name. Every `tailscale` call is made through `deps.exec`, so the contract suite and core's tests run it against a stand-in. A name read is kept, so one start asks `tailscale status` once however many of the operations below need it.
 * @param settings the exposure block's settings
 * @param deps the plugin's `exec` and environment
 */
export function createExposure(settings: PluginSettings, deps: Pick<PluginDeps, "exec" | "env">): Exposure {
  const ports = tailnetPortsOf(settings.tailnetPorts);
  const cli: Cli = { user: userOf(deps.env), run: (args) => deps.exec("tailscale", args, { timeoutMs: TAILSCALE_MS }) };
  const names = nameReader(cli);
  const stateOf = stateReader(cli, names);
  return {
    ...namesAndAddresses(names),
    ...changesBy(cli, stateOf),
    ...readsBy({ cli, names, stateOf, ports }),
  };
}

/** How `tailscale` is run, and whose it is. */
type Cli = Readonly<{ run: TailscaleRun; user: string }>;

/** This machine's tailnet name, or why it cannot be had. */
type SelfName = { name: string } | { why: string };

/** `ask` runs `tailscale status` again; `kept` answers from the name an earlier ask found. */
type Names = Readonly<{ ask: () => SelfName; kept: () => SelfName }>;

/** What a port, or one path of it, carries. */
type StateOf = (port: number, local: number, path: string | undefined) => PortState;

function nameReader(cli: Cli): Names {
  let known: string | null = null;
  const ask = (): SelfName => {
    const answer = askName(cli);
    if ("name" in answer) known = answer.name;
    return answer;
  };
  return { ask, kept: () => (known === null ? ask() : { name: known }) };
}

function askName({ run, user }: Cli): SelfName {
  const status = run(statusArgv());
  if (status.status === null) return { why: TAILSCALE_MISSING };
  const self = status.status === 0 ? parseStatus(status.stdout) : null;
  if (self === null) return { why: refused(status, statusArgv(), user) };
  if (!self.running) return { why: notRunning(self) };
  if (self.name === null) return { why: noName };
  return { name: self.name };
}

function stateReader(cli: Cli, names: Names): StateOf {
  return (port, local, path) => {
    const self = names.kept();
    if ("why" in self) throw new Error(self.why);
    const read = serveConfig(cli);
    if ("why" in read) throw new Error(read.why);
    return path === undefined ? portState(read.config, self.name, { port, local }) : pathState(read.config, self.name, { port, local, path });
  };
}

function serveConfig({ run, user }: Cli): { config: ServeStatus } | { why: string } {
  const result = run(serveStatusArgv());
  const config = result.status === 0 ? parseServeStatus(result.stdout) : null;
  return config === null ? { why: refused(result, serveStatusArgv(), user) } : { config };
}

function namesAndAddresses(names: Names): Pick<Exposure, "machineName" | "hosts" | "origins" | "terminal"> {
  const nameOnce = cachedTailnetName(async () => {
    const self = names.kept();
    return "name" in self ? self.name : null;
  });
  return {
    machineName: nameOnce,
    hosts: (address: Address) => tailnetHosts(address),
    origins: (address: Address) => tailnetOrigins(address),
    terminal: (address: Address) => tailnetTerminal(address),
  };
}

function changesBy(cli: Cli, stateOf: StateOf): Pick<Exposure, "serve" | "unserve"> {
  return { serve: serverBy(cli), unserve: unserverBy(cli, stateOf) };
}

function serverBy({ run, user }: Cli): Exposure["serve"] {
  return (port: number, local: number, options: ServeOptions = {}): ServeResult => {
    const args = serveArgv(port, local, options);
    return resultOf(run(args), args, user);
  };
}

function unserverBy({ run, user }: Cli, stateOf: StateOf): Exposure["unserve"] {
  return (port: number, options: ServeOptions = {}): ServeResult => {
    const why = notTheCallersBecause(port, options, stateOf);
    if (why !== null) return { status: 1, stdout: "", stderr: why, refusal: why };
    const args = removeArgv(port, options);
    return resultOf(run(args), args, user);
  };
}

function readsBy({ cli, names, stateOf, ports }: Readonly<{ cli: Cli; names: Names; stateOf: StateOf; ports: ServedPorts }>): Pick<Exposure, "portState" | "ports" | "readiness" | "claim" | "served"> {
  return {
    portState: (port, local, options) => stateOf(port, local, options?.path),
    ports: () => ports,
    readiness: () => whyUnnamed(names.ask()),
    claim: (port, local, service) => claimRefusal(port, service, () => stateOf(port, local, undefined)),
    served: () => servedKeys(serveConfig(cli)),
  };
}

const whyUnnamed = (self: SelfName): string | null => ("why" in self ? self.why : null);

function claimRefusal(port: number, service: string, read: () => PortState): string | null {
  const state = stateOrReason(read);
  return typeof state === "string" ? state : takenBecause(port, service, state);
}

function servedKeys(read: ReturnType<typeof serveConfig>): string[] {
  if ("why" in read) throw new Error(read.why);
  return Object.keys(read.config.web);
}

/**
 * Why the entry at `port` (or one `path` of it) must not be removed for this caller, or null when it proxies to the caller's own `local` port (contract 1.2). A call that names no `local`, an entry
 * that is free or another's, and a serve config that cannot be read are each refused, so nothing is removed that cannot be proven the caller's. So a test or a second instance on another port leaves the host's real serves alone.
 * @param port the port the entry is on
 * @param options the caller's unserve options
 * @param options.path the path of the entry to remove, when one is named
 * @param options.local the caller's own loopback port
 * @param stateOf what a port carries, read for the caller's check
 */
function notTheCallersBecause(port: number, { path, local }: ServeOptions, stateOf: (port: number, local: number, path: string | undefined) => PortState): string | null {
  const where = `port ${port}${path ?? ""} was not removed`;
  if (local === undefined) return `${where}: unserve names no loopback port, so the entry cannot be proven the caller's`;
  const state = stateOrReason(() => stateOf(port, local, path));
  if (typeof state === "string") return `${where}: ${state}`;
  if (state.kind === "ours") return null;
  return `${where}: it ${state.kind === "free" ? "serves nothing" : `proxies to ${state.proxy ?? "another entry"}`}, not to 127.0.0.1:${local}`;
}

/**
 * What `read` says the port carries, or, when it throws, why it could not say.
 * @param read the reader of the port's state
 */
function stateOrReason(read: () => PortState): PortState | string {
  try {
    return read();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

/**
 * Why a port cannot be taken for `service`, naming the setting to change: it is on Funnel, which makes it public, or another entry holds it. Null when it is free or this board's.
 * @param port the port the board wants
 * @param service the service the port is for, which names the setting to change
 * @param state what the port carries now
 */
function takenBecause(port: number, service: string, state: PortState): string | null {
  const setting = `${BLOCK}.tailnetPorts.${service}`;
  if (state.funnel) return `port ${port} is on Funnel, which makes it public, and the board is never served on Funnel: set \`${setting}\` to a port nothing serves`;
  if (state.kind === "foreign") return `port ${port} already serves ${state.proxy ?? "another entry"} on the tailnet, and the board will not replace it: set \`${setting}\` to a port nothing serves`;
  return null;
}

/**
 * The result of a call, with the sentence a person can act on when it failed.
 * @param run the result of the `tailscale` call
 * @param args the arguments the call was made with
 * @param user the person whose `tailscale` it is
 */
function resultOf(run: TailscaleResult, args: string[], user: string): ServeResult {
  return run.status === 0 ? run : { ...run, refusal: refused(run, args, user) };
}

/**
 * The ports a `tailnetPorts` setting names: `{ ui, terminal }`, 9443 and 9444 by default. Any other key, a port that is not a port, and two equal ports are each refused by name. The host
 * file's reader refuses the same values first, so a bad one is never written; this check runs again at start.
 * @param value the `tailnetPorts` setting as it was read
 */
export function tailnetPortsOf(value: unknown): ServedPorts {
  const at = `${BLOCK}.tailnetPorts`;
  if (value === undefined) return Object.freeze({ ...TAILNET_PORT_DEFAULTS });
  if (!isObject(value) || Object.keys(value).some((key) => key !== "ui" && key !== "terminal")) throw new Error(`${at} ${SERVE_PORTS_SHAPE}`);
  const ports = { ui: servePort(value.ui, `${at}.ui`, TAILNET_PORT_DEFAULTS.ui), terminal: servePort(value.terminal, `${at}.terminal`, TAILNET_PORT_DEFAULTS.terminal) };
  if (ports.ui === ports.terminal) throw new Error(`${at} ui and terminal must be different ports, and both are ${ports.ui}`);
  return Object.freeze(ports);
}

/**
 * A tailnet HTTPS port: a whole number from 1 to 65535.
 * @param value the port as the setting gives it, which may be absent
 * @param field the setting's name, for the message when it is not a port
 * @param fallback the port to use when the setting is absent
 */
function servePort(value: unknown, field: string, fallback: number): number {
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || (value as number) < 1 || (value as number) > 65535) throw new Error(`${field} must be a port from 1 to 65535, not ${JSON.stringify(value)}`);
  return value as number;
}
