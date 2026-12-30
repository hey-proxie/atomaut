// @ts-check
import type { PluginDependencies } from "../../src/plugins/manifest.ts";
import type { OnboardStep, PluginSettings, StepResult } from "../../src/plugins/manifest/module.types.ts";
import { DEFAULT_TERMINAL_PORT, loopbackPort } from "./checks.ts";
import { createExposure, tailnetPortsOf } from "./exposure.ts";
import type { Held, LoopbackPorts, RemovalRefusal } from "./onboard.types.ts";
import { isMissing, operatorFix, refused, serveStatusArgv, statusArgv, TAILNET_PORT_DEFAULTS, TAILSCALE_MS, tailscaleResultOf } from "./tailnet.ts";

/** What onboard says when `tailscale` cannot start. */
export const NOT_ON_PATH = "tailscale is not on PATH: the board and the terminal are served on the tailnet once Tailscale is installed and `tailscale up` has run. `atomaut doctor` says what is missing";

const DEFAULT_UI_PORT = 4748;

const user = (dependencies: Pick<PluginDependencies, "env">): string => dependencies.env.USER ?? dependencies.env.LOGNAME ?? "<user>";

/**
 * Whether Tailscale's CLI is there. One that was stopped or ran out of time is there.
 *
 * @param dependencies the exec that runs the Tailscale CLI
 */
const isInstalled = (dependencies: Pick<PluginDependencies, "exec">): boolean => !isMissing(askStatus(dependencies));

const askStatus = (dependencies: Pick<PluginDependencies, "exec">) => tailscaleResultOf(dependencies.exec("tailscale", statusArgv(), { timeoutMs: TAILSCALE_MS }));

/**
 * The steps report without stopping onboard, since the services are started afterwards and serve their own entries (`atomaut start`), and `atomaut doctor` says what is still missing.
 * An interactive onboard leaves a block that names no ports alone, so a re-onboard changes no host file's meaning; a profile gets the defaults written out.
 */
export const ONBOARD_STEPS: readonly OnboardStep[] = [
  {
    name: "tailscale installed",
    explain: "Says so when Tailscale is not on PATH: the board is served on the tailnet once it is installed and `tailscale up` has run.",
    async run(_settings, dependencies): Promise<StepResult> {
      return isInstalled(dependencies) ? { ok: true, detail: "" } : { ok: false, detail: NOT_ON_PATH, summary: "Tailscale is not installed" };
    },
  },
  {
    name: "tailscale operator",
    explain: "Says the command to run when Tailscale will not let this user change its serve config: make the user its operator.",
    async run(_settings, dependencies): Promise<StepResult> {
      if (!isInstalled(dependencies)) return { ok: true, detail: "" };
      const result = tailscaleResultOf(dependencies.exec("tailscale", serveStatusArgv(), { timeoutMs: TAILSCALE_MS }));
      const isDenied = result.status !== 0 && /access denied/i.test(result.stderr || result.stdout);
      return isDenied ? { ok: false, detail: `${user(dependencies)} is not the operator of this machine's Tailscale, which the board's serve entries need: run \`${operatorFix(user(dependencies))}\``, summary: "Tailscale does not let you change what it serves" } : { ok: true, detail: "" };
    },
  },
  {
    name: "tailnet ports",
    explain: "Names the tailnet ports the board and the terminal are served on (9443 and 9444 unless the block says), says when one is taken, and, for a profile, writes the defaults into the block when it names none.",
    async run(settings, dependencies): Promise<StepResult> {
      const ports = tailnetPortsOf(settings.tailnetPorts);
      const written: PluginSettings = settings.tailnetPorts === undefined && dependencies.answered ? { tailnetPorts: { ...TAILNET_PORT_DEFAULTS } } : {};
      const status = askStatus(dependencies);
      if (isMissing(status)) return { ok: true, detail: "", settings: written };
      if (status.status === null) return { ok: false, detail: refused(status, statusArgv(), user(dependencies)), settings: written, summary: "Tailscale did not answer" };
      const exposure = createExposure(settings, dependencies);
      const local = localPortsOf(settings);
      const taken = (["ui", "terminal"] as const).map((service) => exposure.claim(ports[service], local[service], service)).filter((why) => why !== null);
      return { ok: taken.length === 0, detail: taken.join("; "), settings: written, ...(taken.length > 0 && { summary: "A tailnet port is already taken" }) };
    },
  },
];

/**
 * Takes this board's entries off the tailnet, before the plugin stops being the enabled exposure: each port the plugin serves whose entry is this board's (`ours`) is removed, and no other.
 * A port that is free, or another's, is left as it is. Tailscale that cannot say what it serves (not installed, not Running, not the operator) refuses, by name, so the host file and the
 * machine never disagree: nothing is released that cannot be proven this board's.
 * Everything is read before anything is removed, so a Tailscale that cannot say what it serves removes nothing at all.
 *
 * @param settings the plugin's settings, as the host file holds them
 * @param dependencies the seams core gives the plugin, for the exec that runs Tailscale
 */
export function release(settings: PluginSettings, dependencies: PluginDependencies): StepResult {
  const exposure = createExposure(settings, dependencies);
  const ports = exposure.ports();
  if (ports === null) return { ok: true, detail: "" };
  const held = heldEntries(exposure, ports, localPortsOf(settings));
  return Array.isArray(held) ? removeEntries(exposure, held) : held;
}

function heldEntries(exposure: ReturnType<typeof createExposure>, ports: Readonly<Record<Held["service"], number>>, local: Readonly<Record<Held["service"], number>>): Held[] | StepResult {
  const held: Held[] = [];
  for (const service of ["ui", "terminal"] as const) {
    const refusal = noteIfOurs(exposure, { service, port: ports[service], local: local[service] }, held);
    if (refusal !== null) return refusal;
  }
  return held;
}

function noteIfOurs(exposure: ReturnType<typeof createExposure>, entry: Held, held: Held[]): StepResult | null {
  try {
    held.push(...(exposure.portState(entry.port, entry.local).kind === "ours" ? [entry] : []));
    return null;
  } catch (error) {
    return { ok: false, detail: `cannot take the ${entry.service} entry on tailnet port ${entry.port} off: ${Error.isError(error) ? error.message : String(error)}` };
  }
}

function removeEntries(exposure: ReturnType<typeof createExposure>, held: readonly Held[]): StepResult {
  for (const [index, entry] of held.entries()) {
    const result = exposure.unserve(entry.port, { local: entry.local });
    if (result.status !== 0) return refusedRemoval(exposure, { entry, why: result.refusal ?? result.stderr }, held.slice(0, index));
  }
  if (held.length === 0) return { ok: true, detail: "" };
  return { ok: true, detail: `took this board's tailscale serve entries off the tailnet: ${held.map(({ service, port }) => `${service} (port ${port})`).join(", ")}`, settings: { released: held } };
}

/**
 * The answer when the `refusal`'s entry will not come off. An entry that will not go must not leave the ones `removed` before it off while the file still names this plugin, so they are
 * put back through `exposure`.
 *
 * @param exposure the Tailscale exposure the entries are served through
 * @param refusal the entry that will not come off, and why
 * @param removed the entries already taken off before it
 */
function refusedRemoval(exposure: ReturnType<typeof createExposure>, refusal: RemovalRefusal, removed: readonly Held[]): StepResult {
  const { entry, why } = refusal;
  const back = restoreEntries(exposure, removed);
  return { ok: false, detail: `cannot take the ${entry.service} entry on tailnet port ${entry.port} off: ${why}${removed.length === 0 ? "" : (back.ok ? "; the entries already removed were put back" : `; ${back.detail}`)}` };
}

/**
 * The loopback ports the board's page and the terminal listen on, which `tailscale serve` proxies to.
 *
 * @param settings the plugin's settings, as the host file holds them
 */
export function localPortsOf(settings: PluginSettings): LoopbackPorts {
  return { ui: typeof settings.uiPort === "number" ? settings.uiPort : DEFAULT_UI_PORT, terminal: loopbackPort(settings.terminal) ?? DEFAULT_TERMINAL_PORT };
}

/**
 * Serves each entry again, as `atomaut start` served it.
 *
 * @param exposure the Tailscale exposure the entries are served through
 * @param entries the entries to serve again
 */
function restoreEntries(exposure: ReturnType<typeof createExposure>, entries: readonly Held[]): StepResult {
  const failed = entries.map((entry) => ({ entry, result: exposure.serve(entry.port, entry.local) })).filter(({ result }) => result.status !== 0);
  return failed.length === 0 ? { ok: true, detail: entries.length === 0 ? "" : `put this board's tailscale serve entries back on the tailnet: ${entries.map(({ service, port }) => `${service} (port ${port})`).join(", ")}` }
    : { ok: false, detail: `could not put back the ${failed.map(({ entry }) => `${entry.service} entry on tailnet port ${entry.port}`).join(" and the ")}: run \`atomaut start ${failed[0].entry.service}\`` };
}

/**
 * The inverse of {@link release}, for a change that was refused AFTER the release (the file changed between the readers' look and the save): the entries `released` says it removed are served
 * again, so the host file, which still names this plugin, and the machine agree.
 *
 * @param settings the plugin's settings, as the host file holds them
 * @param dependencies the seams core gives the plugin, for the exec that runs Tailscale
 * @param released the result of the release, whose settings name the entries it removed
 */
export function restore(settings: PluginSettings, dependencies: PluginDependencies, released: StepResult): StepResult {
  const entries = Array.isArray(released.settings?.released) ? (released.settings.released as Held[]) : [];
  return restoreEntries(createExposure(settings, dependencies), entries);
}
