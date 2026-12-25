// @ts-check
import type { PluginDeps as PluginDependencies } from "../../src/plugins/manifest.ts";
import { stackChecks } from "./checks/checks.ts";
import { createCodeHost } from "./code-host/code-host.ts";
import { wrapperChecks } from "./checks/identity-checks.ts";
import { mergeFlowChecks } from "./merge-flow/merge-flow-checks.ts";
import { preflightChecks } from "./checks/preflight-checks.ts";
import type { CodeHost } from "../../src/plugins/contracts/code-host.types.ts";
import type { PluginSettings, PluginCheck } from "../../src/plugins/manifest.types.ts";
export { ONBOARD_STEPS as onboardSteps, keep } from "./onboard.ts";

/**
 * The GitHub code host: it reads nothing until asked, so a host with no `gh` still starts, and doctor says what is missing.
 * `gh` and `git` run through `deps.exec`, so core's tests and the contract suite run with no GitHub.
 * @param _settings the plugin's settings from the manifest, which this host does not read
 * @param dependencies the plugin's dependencies, whose `exec` runs `gh` and `git`
 */
export const create = (_settings: PluginSettings, dependencies: PluginDependencies): CodeHost => createCodeHost(dependencies);

/**
 * The rows doctor shows for the plugin: the installed `gh` wrapper, the roles it routes to Apps and each App's token, then the stacking extension for the workers' account and whether GitHub makes
 * stacked pull requests available, then whether every repository of the host has a merge flow, then whether each declared project board is there and each App is installed on the code
 * repositories.
 * @param settings the plugin's settings from the manifest
 * @param dependencies the plugin's dependencies, which the checks run through
 */
export const doctorChecks = async (settings: PluginSettings, dependencies: PluginDependencies): Promise<readonly PluginCheck[]> => [...(await wrapperChecks(settings, dependencies)), ...(await stackChecks(settings, dependencies)), ...(await mergeFlowChecks(settings, dependencies)), ...(await preflightChecks(settings, dependencies))];


