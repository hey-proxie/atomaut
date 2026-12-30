// @ts-check
/**
 * IT IMPORTS CORE'S TYPES ONLY (ADR 0001), and it never calls Tailscale.
 */
import type { Exposure } from "../../src/plugins/contracts/exposure.types.ts";
import type { PluginDependencies } from "../../src/plugins/manifest.ts";
import type { PluginCheck } from "../../src/plugins/manifest/doctor.types.ts";
import type { PluginSettings } from "../../src/plugins/manifest/module.types.ts";
import { localChecks } from "./checks.ts";
import { createExposure } from "./exposure.ts";

/**
 * The local exposure: it serves nothing, answers no name, and refuses to serve a port.
 * A host that names no exposure runs this plugin, and so does a host whose exposure block is disabled.
 */
export const create = (_settings: PluginSettings, _dependencies: PluginDependencies): Exposure => createExposure();

/**
 * The rows doctor shows for the plugin: the instance and the page answer on loopback, and the terminal address is this machine's.
 * @param settings the plugin's settings from the host file
 * @param dependencies what core gives the plugin
 */
export const doctorChecks = (settings: PluginSettings, dependencies: PluginDependencies): Promise<readonly PluginCheck[]> => localChecks(settings, dependencies);

/** The plugin has no onboard steps: loopback needs nothing installed. */
export const onboardSteps = [] as const;
