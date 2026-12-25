// @ts-check
import type { CodeHost } from "../../src/plugins/contracts/code-host.types.ts";
import type { PluginSettings } from "../../src/plugins/manifest.types.ts";
import type { PluginDeps } from "../../src/plugins/manifest.types.ts";
import type { PluginCheck } from "../../src/plugins/manifest.types.ts";
import { stackChecks } from "./checks/checks.ts";
import { createCodeHost } from "./code-host/code-host.ts";
import { wrapperChecks } from "./checks/identity-checks.ts";
import { mergeFlowChecks } from "./merge-flow/merge-flow-checks.ts";
import { ONBOARD_STEPS } from "./onboard.ts";
import { preflightChecks } from "./checks/preflight-checks.ts";

/**
 * The GitHub code host: it reads nothing until asked, so a host with no `gh` still starts, and doctor says what is missing.
 * `gh` and `git` run through `deps.exec`, so core's tests and the contract suite run with no GitHub.
 * @param _settings the plugin's settings from the manifest, which this host does not read
 * @param deps the plugin's dependencies, whose `exec` runs `gh` and `git`
 */
export const create = (_settings: PluginSettings, deps: PluginDeps): CodeHost => createCodeHost(deps);

/**
 * The rows doctor shows for the plugin: the installed `gh` wrapper, the roles it routes to Apps and each App's token, then the stacking extension for the workers' account and whether GitHub makes
 * stacked pull requests available, then whether every repository of the host has a merge flow, then whether each declared project board is there and each App is installed on the code
 * repositories.
 * @param settings the plugin's settings from the manifest
 * @param deps the plugin's dependencies, which the checks run through
 */
export const doctorChecks = async (settings: PluginSettings, deps: PluginDeps): Promise<readonly PluginCheck[]> => [...(await wrapperChecks(settings, deps)), ...(await stackChecks(settings, deps)), ...(await mergeFlowChecks(settings, deps)), ...(await preflightChecks(settings, deps))];

export const onboardSteps = ONBOARD_STEPS;

export { keep } from "./onboard.ts";
