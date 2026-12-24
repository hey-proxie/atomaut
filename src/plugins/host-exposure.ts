// @ts-check
import { homedir } from "node:os";
import { readTicketSettings } from "../ticket-mode/settings/settings.ts";
import { activatePlugins, realPluginDeps } from "./active.ts";
import type { Exposure } from "./contracts/exposure.ts";
import { exposureSettings } from "./exposure-settings.ts";
import { defaultCatalog } from "./registry.ts";
import { gateHelpers } from "./reviewing-gate.ts";

type Env = Readonly<Record<string, string | undefined>>;

/**
 * The exposure plugin this machine's host file (`ATOMAUT_HOST`) enables, loaded; else the instance's host file's when that one names none. REFUSES, naming it, a host file the readers refuse and an exposure the loader
 * refuses. The event tunnel and the kernel notes ask this instead of running `tailscale` themselves, so a host on `local` refuses them by name rather than failing in a program it does not have. It builds the exposure and nothing else, so it reads no tracker key.
 * @param env the environment the host file is named in, `ATOMAUT_HOST` among it
 * @param home where the instance's host file is looked for
 */
export async function hostExposure(env: Env = process.env, home: string = homedir()): Promise<Exposure> {
  const settings = exposureSettings((named) => readTicketSettings(named, undefined, home), env, home);
  const active = await activatePlugins(settings.providers, defaultCatalog(), { deps: realPluginDeps({ reviewing: gateHelpers(), env, stateDir: settings.stateDir, pick: settings.pick, clones: settings.clones }), blocks: ["exposure"] });
  return active.exposure();
}
