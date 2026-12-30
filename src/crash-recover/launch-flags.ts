/**
 * The launch flags a resumed or one-shot pane is started with, read from the tool checkout's own modules once the recovery has restored them.
 */
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import type { Ports, ResumeAction } from "../crash-recover.types.ts";
import { present } from "../lib/present.ts";
import type { LaunchModules } from "./launch-flags.types.ts";

/**
 * Launch flags need `seat-launch.ts` and `worker-profile.ts`, which read the declarations: imported only here, after the files are restored. The host path comes from `host-config.ts`, the resolver `spawnEnvironment` calls, for the same reason.
 * @param ports the ports the recovery runs on, with the launch flags and the host path added
 * @param tool the tool checkout whose modules are imported
 */
export function withLaunchFlags(ports: Ports, tool: string): Ports {
  const modules: LaunchModules = {};
  return {
    ...ports,
    prepare: () => importLaunchModules(modules, tool),
    hostPath: () => present(modules.hostConfig, "the tool's host-config module").hostConfigPath(),
    flagsFor: (action) => launchFlags(modules, action),
  };
}

/**
 * The flags a seat or a one-shot agent is resumed with.
 * @param modules the imported modules
 * @param action the pane to resume
 */
export function launchFlags(modules: LaunchModules, action: ResumeAction): string[] {
  return action.role === "seat" ? seatFlags(modules, action) : oneShotFlags(modules, action);
}

function oneShotFlags({ profile: loaded }: LaunchModules, { profile: launch }: ResumeAction): string[] {
  const profile = present(loaded, "the tool's worker-profile module");
  const model = launch.model ?? "sonnet";
  const window = /haiku/.test(model) ? profile.HAIKU_AUTOCOMPACT_WINDOW_TOKENS : profile.AUTOCOMPACT_WINDOW_TOKENS;
  return profile.agentArguments({ kind: "claude", model, effort: launch.effort ?? "high", autocompactWindow: window });
}

function seatFlags({ seatLaunch }: LaunchModules, { profile: launch }: ResumeAction): string[] {
  return present(seatLaunch, "the tool's seat-launch module").seatStartFlags(launch);
}

/**
 * Each module is kept as soon as it is imported, so a later one that fails leaves the earlier ones usable.
 * @param modules where the imported modules are kept
 * @param tool the tool checkout whose modules are imported
 */
export async function importLaunchModules(modules: LaunchModules, tool: string): Promise<void> {
  const load = (module: string) => import(pathToFileURL(join(tool, module)).href);
  Object.assign(modules, { seatLaunch: await load("src/ticket-mode/liaison/seat-launch.ts") });
  Object.assign(modules, { profile: await load("src/worker-profile.ts") });
  Object.assign(modules, { hostConfig: await load("src/host/host-config.ts") });
}
