// @ts-check
import { homedir } from "node:os";

import { readTicketSettings } from "../../ticket-mode/settings/host-file-reading.ts";
import { activatePlugins, realPluginDependencies } from "../active.ts";
import type { Exposure } from "../contracts/exposure.types.ts";
import { gateHelpers } from "../handed-to-plugins/reviewing-gate.ts";
import type { Environment } from "../index.types.ts";
import { defaultCatalog } from "../registry.ts";
import { exposureSettings } from "./exposure-settings.ts";

/**
 * The exposure plugin this machine's host file (`ATOMAUT_HOST`) enables, loaded; else the instance's host file's when that one names none. REFUSES, naming it, a host file the readers refuse and an exposure the loader
 * refuses. The event tunnel and the kernel notes ask this instead of running `tailscale` themselves, so a host on `local` refuses them by name rather than failing in a program it does not have. It builds the exposure and nothing else, so it reads no tracker key.
 * @param environment the environment the host file is named in, `ATOMAUT_HOST` among it
 * @param home where the instance's host file is looked for
 */
export async function hostExposure(environment: Environment = process.env, home: string = homedir()): Promise<Exposure> {
  const settings = exposureSettings((named) => readTicketSettings(named, undefined, home), environment, home);
  const active = await activatePlugins(settings.providers, defaultCatalog(), { deps: realPluginDependencies({ reviewing: gateHelpers(), env: environment, stateDir: settings.stateDir, pick: settings.pick, clones: settings.clones }), blocks: ["exposure"] });
  return active.exposure();
}
