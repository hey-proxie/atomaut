// @ts-check
import type { CodeHost } from "../../src/plugins/contracts/code-host.types.ts";
import type { PluginDependencies } from "../../src/plugins/manifest.ts";
import type { PluginCheck } from "../../src/plugins/manifest/doctor.types.ts";
import type { PluginSettings } from "../../src/plugins/manifest/module.types.ts";
import { stackChecks } from "./checks/checks.ts";
import { doctorGhDependencies, rateLimitsAsWarnings } from "./checks/doctor-gh.ts";
import { wrapperChecks } from "./checks/identity-checks.ts";
import { preflightChecks } from "./checks/preflight-checks.ts";
import { createCodeHost } from "./code-host/code-host.ts";
import { mergeFlowChecks } from "./merge-flow/merge-flow-checks.ts";
import { workerAccount } from "./stack/stack-extension.ts";
export { keep, ONBOARD_STEPS as onboardSteps } from "./onboard.ts";

/**
 * The GitHub code host: it reads nothing until asked, so a host with no `gh` still starts, and doctor says what is missing.
 * `gh` and `git` run through `deps.exec`, so core's tests and the contract suite run with no GitHub.
 * @param settings the plugin's settings from the manifest, of which only the workers' `gh` folder is read
 * @param dependencies the plugin's dependencies, whose `exec` runs `gh` and `git`
 */
export const create = (settings: PluginSettings, dependencies: PluginDependencies): Required<CodeHost> => createCodeHost(dependencies, { listingDir: dependencies.env.GH_CONFIG_DIR || workerAccount(settings.gh, {}).GH_CONFIG_DIR });

/**
 * The rows doctor shows for the plugin: the installed `gh` wrapper, the roles it routes to Apps and each App's token, then the stacking extension for the workers' account and whether GitHub makes
 * stacked pull requests available, then whether every repository of the host has a merge flow, then whether each declared project board is there and each App is installed on the code
 * repositories.
 * @param settings the plugin's settings from the manifest
 * @param dependencies the plugin's dependencies, which the checks run through
 */
export async function doctorChecks(settings: PluginSettings, dependencies: PluginDependencies): Promise<readonly PluginCheck[]> {
  const guarded = doctorGhDependencies(dependencies);
  const rows = [...(await wrapperChecks(settings, guarded)), ...(await stackChecks(settings, guarded)), ...(await mergeFlowChecks(settings, guarded)), ...(await preflightChecks(settings, guarded))];
  return rateLimitsAsWarnings(rows);
}


