// @ts-check
import type { Repair } from "../../src/plugins/manifest.types.ts";
import type { PluginSettings } from "../../src/plugins/manifest.types.ts";
import type { PluginRepairs } from "../../src/plugins/manifest.types.ts";
import type { PluginDeps } from "../../src/plugins/manifest.types.ts";
import type { PluginCheck } from "../../src/plugins/manifest.types.ts";

const ok = (name: string, detail: string): PluginCheck => ({ name, ok: true, detail, fix: null });
const failed = (name: string, detail: string, fix: string): PluginCheck => ({ name, ok: false, detail, fix });

/** How long a loopback port is given to answer. */
export const ANSWER_MS = 2000;

const DEFAULT_PORT = 4747;
const DEFAULT_UI_PORT = 4748;

const portOf = (value: unknown, fallback: number): number => (typeof value === "number" ? value : fallback);

type Service = "instance" | "ui";

/**
 * The repair of a silent service: `atomaut start <service>`, core's own repair of the service rows, so the two run it once. Core's row of the same service comes first and reads its state, so it decides
 * (`repairAll`). This row decides only where core's passes (a service answering on another port), and then holds the start as the strictest case: the instance's start is a restart of what live runs use, and waits
 * while one is; the page's is a start of a service that may have been stopped on purpose, which the update leaves.
 * @param repairs the core's repair helpers, which run `atomaut start`
 * @param service the silent service, `instance` or `ui`
 */
const startRepair = (repairs: PluginRepairs, service: Service): Repair => repairs.agentOrg(["start", service], service === "instance" ? "restart" : "start");

/**
 * The rows of the local exposure.
 * It never calls Tailscale: the switch to this plugin takes a tailscale exposure's entries off the tailnet (`atomaut plugin enable local`), and refuses a switch that cannot, so there is nothing on the tailnet to look for.
 * @param settings the local plugin's settings
 * @param deps the core's probe and repair helpers
 */
export async function localChecks(settings: PluginSettings, deps: PluginDeps): Promise<PluginCheck[]> {
  return [await portsCheck(settings, deps), terminalCheck(settings)];
}

/**
 * The board links a run to the terminal only when the address is this machine's loopback.
 * @param settings the local plugin's settings
 */
function terminalCheck(settings: PluginSettings): PluginCheck {
  const address = typeof settings.terminal === "string" ? settings.terminal : null;
  if (address === null) return ok("local terminal", "no terminal address is set, so the board links no run to a terminal");
  return loopbackPort(address) === null ? ok("local terminal", `the terminal address is ${address}, served by another machine`)
    : ok("local terminal", `the terminal address is on this machine's loopback, port ${loopbackPort(address)}`);
}

/**
 * The port of a `terminal` template on this machine's loopback, or null for one served anywhere else.
 * @param template the configured terminal address, of any type
 */
export function loopbackPort(template: unknown): number | null {
  if (typeof template !== "string") return null;
  const match = /^http:\/\/(?:127\.0\.0\.1|localhost):(\d+)(?:[/?]|$)/.exec(template.replace(/\{[a-z]+\}/g, "x"));
  return match ? Number(match[1]) : null;
}

/**
 * The instance's port and the page's both answer on 127.0.0.1: a service that is registered but crashed does not.
 * @param settings the local plugin's settings, which may name the two ports
 * @param deps the core's probe helper
 */
async function portsCheck(settings: PluginSettings, deps: PluginDeps): Promise<PluginCheck> {
  const ports: { service: Service; port: number }[] = [{ service: "instance", port: portOf(settings.port, DEFAULT_PORT) }, { service: "ui", port: portOf(settings.uiPort, DEFAULT_UI_PORT) }];
  const silent: { service: Service; port: number }[] = [];
  for (const entry of ports) {
    if (await deps.probe({ host: "127.0.0.1", port: entry.port, tls: false, timeoutMs: ANSWER_MS }) === null) silent.push(entry);
  }
  if (silent.length === 0) return ok("local ports", ports.map(({ service, port }) => `${service} answers on 127.0.0.1:${port}`).join(", "));
  const row = failed("local ports", `nothing answers on 127.0.0.1 for the ${silent.map(({ service, port }) => `${service} (port ${port})`).join(" and the ")}`, `run \`atomaut start ${silent[0].service}\``);
  return deps.repairs === undefined ? row : { ...row, repair: startRepair(deps.repairs, silent[0].service) };
}
