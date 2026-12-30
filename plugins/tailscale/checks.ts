// @ts-check
import type { PluginDependencies } from "../../src/plugins/manifest.ts";
import type { PluginCheck, Repair } from "../../src/plugins/manifest/doctor.types.ts";
import type { PluginSettings } from "../../src/plugins/manifest/module.types.ts";
import type { AnsweringCheckInput, EntryCheckInput, LocalPorts, ServedChecksInput, ServedPort, TailnetInput } from "./checks.types.ts";
import { tailnetPortsOf } from "./exposure.ts";
import { isMissing, parseServeStatus, parseStatus, portState, serveStatusArgv, statusArgv, tailnetHosts, TAILSCALE_MS, tailscaleResultOf } from "./tailnet.ts";
import type { PortState, Self, TailscaleResult } from "./tailnet.types.ts";

const ok = (name: string, detail: string): PluginCheck => ({ name, ok: true, detail, fix: null });
const failed = (name: string, detail: string, fix: string): PluginCheck => ({ name, ok: false, detail, fix });

/** How long a served port is given to answer. */
export const ANSWER_MS = 2000;

/** The loopback port the page listens on, when the host names none. */
const DEFAULT_UI_PORT = 4748;

/**
 * The terminal service's default port (`install/terminal.ts` `DEFAULT_TERMINAL_PORT`, which a test of this plugin pins this to): the port `tailscale serve` proxies the terminal to when
 * `terminal` names none on this machine's loopback.
 */
export const DEFAULT_TERMINAL_PORT = 7318;

/**
 * `check` with `repair`, when it failed and there is one.
 * @param check the check's own row
 * @param repair the repair that fixes it, when there is one
 */
const withRepair = (check: PluginCheck, repair: Repair | undefined): PluginCheck => (repair === undefined || check.ok ? check : { ...check, repair });

/**
 * The repair of a served service whose entry is gone or which does not answer: `atomaut start <service>`, which starts it and serves its entry again, as core's service rows repair. `atomaut stop` takes a
 * service's entry off on purpose, so the start is one the update leaves (`start`) and `doctor --fix` runs. A running service's lost entry is put back by the instance itself (`reapplyServes`). None where the dependencies give no
 * repairs.
 * @param dependencies what core gives the plugin, which holds the repairs
 * @param service the served service's name
 */
const startRepair = (dependencies: PluginDependencies, service: string): Repair | undefined => dependencies.repairs?.agentOrg(["start", service], "start");

/**
 * A fix that is Tailscale's own install, login or admin console: a person's account, so nothing runs it.
 * @param says what the person does to fix it
 */
const tailscaleAccess = (says: string): Repair => ({ item: "access", says });

/**
 * The tailnet as the board uses it: this machine is Running with a DNS name, and each served port has its entry, is not on Funnel, and answers under the name. Any `tailscale` call that
 * fails is one row with its fix, and judges no entry from what it could not read.
 * Asked only for a host that enables the plugin, so a host on `local` is never asked about Tailscale.
 * @param settings the plugin's settings from the host file
 * @param dependencies what core gives the plugin
 */
export async function tailnetChecks(settings: PluginSettings, dependencies: PluginDependencies): Promise<PluginCheck[]> {
  const ports = portsOrFailure(settings);
  if ("ok" in ports) return [ports];
  const status = runTailscale(dependencies, statusArgv());
  const self = status.status === 0 ? parseStatus(status.stdout) : null;
  if (self === null || !self.running || self.name === null) return [notOnTailnetCheck(status, self)];
  return servedTailnetChecks({ tailnet: { name: self.name, ip: self.ip }, ports, local: localPortsOf(settings), dependencies });
}

function runTailscale(dependencies: PluginDependencies, commandArguments: string[]): TailscaleResult {
  return tailscaleResultOf(dependencies.exec("tailscale", commandArguments, { timeoutMs: TAILSCALE_MS }));
}

/**
 * The loopback ports the served entries proxy to: the page's, and the terminal's.
 * @param settings the plugin's settings from the host file
 */
function localPortsOf(settings: PluginSettings): LocalPorts {
  const uiPort = typeof settings.uiPort === "number" ? settings.uiPort : DEFAULT_UI_PORT;
  return { ui: uiPort, terminal: loopbackPort(settings.terminal) ?? DEFAULT_TERMINAL_PORT };
}

async function servedTailnetChecks(input: TailnetInput): Promise<PluginCheck[]> {
  const { tailnet, ports, local, dependencies } = input;
  const serve = runTailscale(dependencies, serveStatusArgv());
  const entries = serve.status === 0 ? parseServeStatus(serve.stdout) : null;
  if (entries === null) return serveUnreadableChecks(tailnet.name, serve);
  return [
    ok("tailscale", `Running as ${tailnet.name}`),
    ...(await servedChecks({ served: { service: "ui", port: ports.ui, local: local.ui }, tailnet, entries, dependencies })),
    ...(await servedChecks({ served: { service: "terminal", port: ports.terminal, local: local.terminal }, tailnet, entries, dependencies })),
  ];
}

/** The fix for a `tailscale` that was stopped or ran out of time: nothing is known to be wrong with it, so it is asked again. */
const ASK_AGAIN = "run `atomaut doctor` again";

/** Whether the `tailscale` of `result` is there and gave no exit status: it was stopped, ran past its time limit or could not be run. PURE. */
const didGiveNoStatus = (result: TailscaleResult): boolean => result.status === null && !isMissing(result);

/**
 * The rows of a machine whose serve config cannot be read.
 * @param name the machine's DNS name
 * @param serve the result of `tailscale serve status`
 */
function serveUnreadableChecks(name: string, serve: TailscaleResult): PluginCheck[] {
  const unread = "`tailscale serve status --json` did not answer";
  const row = didGiveNoStatus(serve) ? failed("tailscale serve", unread, ASK_AGAIN)
    : withRepair(failed("tailscale serve", unread, "run `sudo tailscale up`, then `atomaut doctor` again"), tailscaleAccess("log this machine in to Tailscale"));
  return [ok("tailscale", `Running as ${name}`), row];
}

/**
 * The tailnet ports `settings` name, or the failed row that says what is wrong with them.
 * @param settings the plugin's settings from the host file
 */
function portsOrFailure(settings: PluginSettings): ReturnType<typeof tailnetPortsOf> | PluginCheck {
  try {
    return tailnetPortsOf(settings.tailnetPorts);
  } catch (error) {
    return failed("tailscale ports", (error as Error).message, "set tickets.providers.exposure.tailnetPorts to two different ports, or remove it");
  }
}

/**
 * The row of a machine that is not on its tailnet by name, from the result of `tailscale status` and the `self` it printed.
 * @param status the result of `tailscale status`
 * @param self the machine as `tailscale status` printed it, or null when it did not answer
 */
function notOnTailnetCheck(status: TailscaleResult, self: Self | null): PluginCheck {
  if (isMissing(status)) return withRepair(failed("tailscale", "tailscale is not on PATH", "install Tailscale, then run `tailscale up`"), tailscaleAccess("install Tailscale and log this machine in"));
  const unread = "`tailscale status --json` did not answer";
  if (didGiveNoStatus(status)) return failed("tailscale", unread, ASK_AGAIN);
  const detail = self === null ? unread : (self.running ? "this machine has no DNS name" : `Tailscale is ${self.state}, not Running`);
  return withRepair(failed("tailscale", detail, "run `sudo tailscale up`, and turn MagicDNS on in the admin console"), tailscaleAccess("log this machine in to Tailscale, and turn MagicDNS on"));
}

/**
 * The checks of one served port: its entry, that it is not on Funnel, and that it answers under the machine's name.
 * A port that serves another entry needs a port chosen for this board, which no command knows, so that row has no repair.
 * Funnel decides who on the internet reaches the board: a security setting, so a person's to change.
 * A port another entry holds is not this board's to serve, so a start is refused there: the entry row says the port to choose.
 * @param input what the check reads
 * @param input.served the port being checked
 * @param input.tailnet the machine on the tailnet
 * @param input.tailnet.name the machine's DNS name
 * @param input.tailnet.ip the machine's address on the tailnet, or null when it has none
 * @param input.entries the served entries, as `tailscale serve status` printed them
 * @param input.dependencies what core gives the plugin
 */
async function servedChecks(input: ServedChecksInput): Promise<PluginCheck[]> {
  const { served, tailnet, entries, dependencies } = input;
  const { name, ip } = tailnet;
  const { port, local } = served;
  const state = portState(entries, name, { port, local });
  const entry = entryCheck({ served, name, state, dependencies });
  const only = onlyCheck(served, state);
  const status = ip === null ? null : await dependencies.probe({ host: ip, port, tls: true, servername: name, hostHeader: tailnetHosts({ name, port })[0], timeoutMs: ANSWER_MS });
  return [entry, only, answeringCheck({ served, name, state, status, dependencies })];
}

function entryCheck(input: EntryCheckInput): PluginCheck {
  const { served, name, state, dependencies } = input;
  const { service, port, local } = served;
  const url = `https://${name}:${port}/`;
  const setting = `tickets.providers.exposure.tailnetPorts.${service}`;
  return state.kind === "ours" ? ok(`${service} tailnet entry`, `${url} serves 127.0.0.1:${local}`)
    : (state.kind === "free" ? withRepair(failed(`${service} tailnet entry`, `nothing serves port ${port} on the tailnet`, `run \`atomaut start ${service}\``), startRepair(dependencies, service))
      : failed(`${service} tailnet entry`, `port ${port} serves ${state.proxy ?? "another entry"} instead`, `set \`${setting}\` to a port nothing serves, then run \`atomaut start ${service}\``));
}

function onlyCheck(served: ServedPort, state: PortState): PluginCheck {
  const { service, port } = served;
  return state.funnel
    ? withRepair(failed(`${service} tailnet only`, `Funnel is on for port ${port}, which makes it public`, `turn Funnel off for port ${port} with \`tailscale funnel --https=${port} off\`, which leaves the other entries alone`),
      { item: "access", says: `turn Funnel off for port ${port}` })
    : ok(`${service} tailnet only`, `port ${port} is not on Funnel`);
}

function answeringCheck(input: AnsweringCheckInput): PluginCheck {
  const { served, name, state, status, dependencies } = input;
  const { service, port } = served;
  const url = `https://${name}:${port}/`;
  return status !== null && status < 500 ? ok(`${service} tailnet answering`, `${url} answers`)
    : withRepair(failed(`${service} tailnet answering`, `nothing answers ${url}`, state.kind === "ours" ? `read the service's log, then run \`atomaut start ${service}\` to restart it` : `run \`atomaut start ${service}\``),
      state.kind === "foreign" ? undefined : startRepair(dependencies, service));
}

/**
 * The port of a `terminal` template on this machine's loopback, or null for one served anywhere else.
 * @param template the `terminal` setting of the host file, as written
 */
export function loopbackPort(template: unknown): number | null {
  if (typeof template !== "string") return null;
  const match = /^http:\/\/(?:127\.0\.0\.1|localhost):(\d+)(?:[/?]|$)/.exec(template.replaceAll(/\{[a-z]+\}/g, "x"));
  return match ? Number(match[1]) : null;
}
