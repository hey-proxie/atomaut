// @ts-check
/**
 * Every `tailscale` call is made in this folder and nowhere else. Imports core's types only (ADR 0001).
 */
import type { PluginDeps as PluginDependencies } from "../../src/plugins/manifest.ts";
import { tailnetChecks } from "./checks.ts";
import { createExposure } from "./exposure.ts";
import type { Exposure } from "../../src/plugins/contracts/exposure.types.ts";
import type { PluginSettings, PluginCheck } from "../../src/plugins/manifest.types.ts";
export { ONBOARD_STEPS as onboardSteps, release, restore } from "./onboard.ts";

/**
 * The Tailscale exposure for an exposure block: it asks Tailscale nothing until it is asked, so a host without it still starts, and doctor says what is missing.
 * @param settings the exposure block's settings
 * @param dependencies the plugin's dependencies
 */
export const create = (settings: PluginSettings, dependencies: PluginDependencies): Exposure => createExposure(settings, dependencies);

/**
 * The rows doctor shows for the plugin: Tailscale is Running with a name, and each served port has this board's entry, is off Funnel and answers.
 * @param settings the plugin's settings block
 * @param dependencies the plugin's dependencies
 */
export const doctorChecks = (settings: PluginSettings, dependencies: PluginDependencies): Promise<readonly PluginCheck[]> => tailnetChecks(settings, dependencies);


