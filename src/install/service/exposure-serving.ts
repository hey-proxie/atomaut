// @ts-check
/** The exposure's serves of the page and the terminal: whether each is served, put back when its port is free, and removed when its service stops. */
import { join } from "node:path";
import { loadActive, realPluginDeps } from "../../plugins/active.ts";
import type { Exposure } from "../../plugins/contracts/exposure.types.ts";
import type { PluginDeps } from "../../plugins/manifest.types.ts";
import { defaultCatalog } from "../../plugins/registry.ts";
import { gateHelpers } from "../../plugins/reviewing-gate.ts";
import { resolveProviders } from "../../ticket-mode/providers/providers.ts";
import { uiPortOf } from "../../ticket-mode/settings/settings.ts";
import { hostFilePath } from "../paths.ts";
import { ServiceRefusal } from "./service-refusal.ts";
import { terminalTarget } from "../terminal.ts";
import { hostObject } from "./host-file-reads.ts";
import { serviceState } from "./service-state.ts";
import type { ServiceDeps, ServiceName } from "./service-types.ts";

/** A served service that started on loopback, and whose entry on the network was then refused: it runs, and the exposure does not reach it. */
export class TailnetRefusal extends ServiceRefusal {}

/** A service the exposure serves: `ui` or `terminal`, the port it is served on, the loopback port it listens on and the exposure proxies to, and the exposure that serves it. */
export type Served = Readonly<{ name: "ui" | "terminal"; port: number; local: number; exposure: Exposure }>;

/** What {@link reapplyServes} found at one served service's port: this board's entry already there, put back, another's (left alone), or a port it could not read or serve. */
export type ServeCheck = Readonly<{ service: "ui" | "terminal"; state: "present" | "reapplied" | "foreign" | "refused"; port: number | null; why?: string }>;

/** The services the exposure serves, in the order they are checked. */
const SERVED_SERVICES = ["ui", "terminal"] as const;

/**
 * Put back the board's and the terminal's serves that are gone (A11-279). The exposure's serves were set only when `atomaut start` ran, so a host that restarted, a tailscaled that restarted, or a `tailscale serve` that removed them left
 * every terminal link dead until a person served them again (2026-10-25: twice). For each service the exposure serves that is REGISTERED AND RUNNING (a service `atomaut stop` stopped keeps its unit file, and its serve was removed on purpose): a port with this board's entry is left as it is, a free port is served again, and a
 * port another entry holds (or that is open to the internet) is reported and never touched. A host the readers refuse, an exposure that is not ready, and a serve that fails are each one `refused` check with the sentence to act on. NEVER
 * THROWS: it runs inside the instance's tick. A service that is not registered or not running, and a host on `local`, have no check.
 * @param deps the machine
 */
export async function reapplyServes(deps: ServiceDeps): Promise<readonly ServeCheck[]> {
  const checks: ServeCheck[] = [];
  for (const name of SERVED_SERVICES) {
    const check = await checkServe(name, deps);
    if (check !== null) checks.push(check);
  }
  return checks;
}

/** The serve check of `name`, or null when there is none to make. Whatever throws while `deps` are asked is a `refused` check. */
async function checkServe(name: "ui" | "terminal", deps: ServiceDeps): Promise<ServeCheck | null> {
  try {
    if (serviceState(name, deps) !== "running") return null;
    return await reapplyOne(name, deps);
  } catch (err) {
    return { service: name, state: "refused", port: null, why: err instanceof Error ? err.message : String(err) };
  }
}

/** The serve check of one running service that the exposure serves: its entry is looked at, and put back when the port is free. PRESENT is the answer for this board's own entry; a port another entry holds is `foreign` and is never touched.
 * @param name the service
 * @param deps the machine
 */
async function reapplyOne(name: "ui" | "terminal", deps: ServiceDeps): Promise<ServeCheck | null> {
  const served = await servedAt(name, deps);
  if (served === null) return null;
  const { exposure, port, local } = served;
  const not = (why: string): ServeCheck => ({ service: name, state: "refused", port, why });
  const unready = exposure.readiness();
  if (unready !== null) return not(unready);
  const state = exposure.portState(port, local);
  if (state.kind === "ours" && !state.funnel) return { service: name, state: "present", port };
  if (state.kind !== "free" || state.funnel) return { service: name, state: "foreign", port, why: exposure.claim(port, local, name) ?? `port ${port} serves ${state.proxy ?? "another entry"}` };
  return serveFreePort(name, served);
}

function serveFreePort(name: "ui" | "terminal", served: Served): ServeCheck {
  const result = served.exposure.serve(served.port, served.local);
  return result.status === 0 ? { service: name, state: "reapplied", port: served.port } : { service: name, state: "refused", port: served.port, why: result.refusal ?? result.stderr };
}

/**
 * Which port `name` is served on by the exposure, and the loopback port it listens on. Null when the service is not served: the instance and auto-update never are, and neither is a
 * host whose exposure serves nothing (`local`). A host file the readers refuse, or an exposure whose settings are not valid, is refused by name.
 * @param name the service
 * @param deps the machine
 */
export async function servedAt(name: ServiceName, deps: ServiceDeps): Promise<Served | null> {
  if (name !== "ui" && name !== "terminal") return null;
  const host = hostObject(deps);
  if (host === null) return null;
  const block = ticketsBlockOf(host, deps);
  const exposure = await exposureOf(host, deps);
  const ports = exposure.ports();
  if (ports === null) return null;
  return { name, port: ports[name], local: name === "ui" ? uiPortOf(block as Record<string, unknown>) : terminalTarget(host).port, exposure };
}

function ticketsBlockOf(host: Record<string, unknown>, deps: ServiceDeps): unknown {
  const block = host.tickets ?? {};
  if (typeof block !== "object" || block === null || Array.isArray(block)) {
    throw new ServiceRefusal(`the \`tickets\` block of ${hostFilePath(deps.env, deps.home, deps.read)} must be an object, so the exposure cannot be checked`);
  }
  return block;
}

/** The exposure plugin a host file enables, loaded with every program it runs going through `deps.run`. REFUSES, naming it, a host file the readers refuse and a plugin the loader refuses.
 * @param host the host file's JSON object
 * @param deps the machine
 */
async function exposureOf(host: Record<string, unknown>, deps: ServiceDeps): Promise<Exposure> {
  return deps.exposure !== undefined ? deps.exposure(host) : bundledExposure(host, deps);
}

/** The bundled exposure plugin `host` enables, loaded over `deps`, with a refusal said as the service's own. */
async function bundledExposure(host: Record<string, unknown>, deps: ServiceDeps): Promise<Exposure> {
  try {
    const active = await loadExposurePlugin(host, deps);
    return active.exposure();
  } catch (err) {
    throw err instanceof Error ? new ServiceRefusal(err.message) : err;
  }
}

/** Loads the exposure concern of `host`'s plugins over `deps`. The person who started the service is the operator Tailscale's refusal names, so their name goes in the environment the plugin reads it from. */
function loadExposurePlugin(host: Record<string, unknown>, deps: ServiceDeps) {
  const stateDir = typeof host.stateDir === "string" ? host.stateDir : join(deps.home, ".local", "state", "atomaut");
  const exec: PluginDeps["exec"] = (file, args) => deps.run(file, [...args]);
  const env = { ...deps.env, USER: deps.user };
  return loadActive(resolveProviders(host), defaultCatalog(), { deps: { ...realPluginDeps({ reviewing: gateHelpers(), env, stateDir, pick: "assigned" }), exec }, blocks: ["exposure"] });
}

/**
 * Removes this service's own entry from the exposure, once the service has stopped. Only that port's entry is removed, and only when it still proxies to this service.
 * @param served the service, its port, its loopback port and its exposure
 */
export function removeServe(served: Served): void {
  const left = `the ${served.name} service is stopped, but its entry on port ${served.port} was not removed`;
  if (portStateOrRefuse(served, left).kind !== "ours") return;
  const removed = served.exposure.unserve(served.port, { local: served.local });
  if (removed.status !== 0) throw new ServiceRefusal(`${left}: ${removed.refusal ?? removed.stderr}`);
}

/** The state of the port `served` is on. REFUSES, after what was `left` undone, an exposure that cannot say. */
function portStateOrRefuse(served: Served, left: string) {
  try {
    return served.exposure.portState(served.port, served.local);
  } catch (err) {
    throw new ServiceRefusal(`${left}: ${(err as Error).message}`);
  }
}

/**
 * The name the exposure answers to: refuses before anything starts when this machine cannot be served, with the exposure's own sentence and its fix.
 * @param served the service, its port and its exposure
 */
export async function machineName(served: Served): Promise<string> {
  const { exposure } = served;
  const why = exposure.readiness();
  if (why !== null) throw new ServiceRefusal(why);
  const name = await exposure.machineName();
  if (name === null) throw new ServiceRefusal("the exposure has no name for this machine, so there is no name for the board to answer to");
  return name;
}

export function refuseTakenPort(served: Served): void {
  const taken = served.exposure.claim(served.port, served.local, served.name);
  if (taken !== null) throw new ServiceRefusal(taken);
}
