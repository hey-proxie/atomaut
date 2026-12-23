// @ts-check
// module: the exposure plugin the machine's host file enables, for a process that is not the board (A11-162)
//
// THE EVENT TUNNEL'S UNIT AND THE KERNEL NOTES SERVE AND READ THE MACHINE'S ADDRESSES, and they used to run `tailscale` themselves. They ask the exposure the host file enables instead,
// which is how a host on `local` refuses them by name rather than failing in a program it does not have. It builds the exposure and nothing else, so it reads no tracker key.
//
// Which host file names the exposure is `exposure-settings.ts`'s.
import { homedir } from "node:os";
import { readTicketSettings } from "../ticket-mode/settings.ts";
import { activatePlugins, realPluginDeps } from "./active.ts";
import type { Exposure } from "./contracts/exposure.ts";
import { exposureSettings } from "./exposure-settings.ts";
import { defaultCatalog } from "./registry.ts";
import { gateHelpers } from "./reviewing-gate.ts";

type Env = Readonly<Record<string, string | undefined>>;

/**
 * The exposure plugin this machine's host file (`ATOMAUT_HOST`) enables, loaded; else the instance's host file's when that one names none. REFUSES, naming it, a host file the readers refuse and an exposure the loader
 * refuses. `home` is where the instance's host file is looked for.
 */
export async function hostExposure(env: Env = process.env, home: string = homedir()): Promise<Exposure> {
  const settings = exposureSettings((named) => readTicketSettings(named, undefined, home), env, home);
  const active = await activatePlugins(settings.providers, defaultCatalog(), realPluginDeps({ reviewing: gateHelpers(), env, stateDir: settings.stateDir, pick: settings.pick, clones: settings.clones }), undefined, ["exposure"]);
  return active.exposure();
}
