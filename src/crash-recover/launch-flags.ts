/**
 * The launch flags a resumed or one-shot pane is started with, read from the tool checkout's own modules once the recovery has restored them.
 */
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import type { PaneAction } from "./pane-plan.ts";

export type LaunchModules = { release?: any; profile?: any; hostConfig?: any };

type ResumeAction = Extract<PaneAction, { kind: "resume" }>;

/**
 * Each module is kept as soon as it is imported, so a later one that fails leaves the earlier ones usable.
 * @param modules where the imported modules are kept
 * @param tool the tool checkout whose modules are imported
 */
export async function importLaunchModules(modules: LaunchModules, tool: string): Promise<void> {
  const load = (module: string) => import(pathToFileURL(join(tool, module)).href);
  await load("src/wake.ts");
  Object.assign(modules, { release: await load("src/wake/release-line-and-seats.ts") });
  Object.assign(modules, { profile: await load("src/worker-profile.ts") });
  Object.assign(modules, { hostConfig: await load("src/host/host-config.ts") });
}

/**
 * The flags a seat or a one-shot agent is resumed with.
 * @param modules the imported modules
 * @param action the pane to resume
 */
export function launchFlags(modules: LaunchModules, action: ResumeAction): string[] {
  return action.role === "seat" ? seatFlags(modules, action) : oneShotFlags(modules, action);
}

function seatFlags({ release }: LaunchModules, { profile: launch }: ResumeAction): string[] {
  return release.seatStartFlags({ model: launch.model, effort: launch.effort, autocompact: launch.autocompact });
}

function oneShotFlags({ profile }: LaunchModules, { profile: launch }: ResumeAction): string[] {
  const model = launch.model ?? "sonnet";
  const window = /haiku/.test(model) ? profile.HAIKU_AUTOCOMPACT_WINDOW_TOKENS : profile.AUTOCOMPACT_WINDOW_TOKENS;
  return profile.agentArgs({ kind: "claude", model, effort: launch.effort ?? "high", autocompactWindow: window }, {});
}
