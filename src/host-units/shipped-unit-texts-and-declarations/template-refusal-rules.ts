/** The four rules a unit template must pass to be shipped to a host, and what they read about the project and its exposure. */

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { hostConfigPath } from "../../host/host-config.ts";
import { hostFilePath } from "../../install/paths.ts";
import { exposureSettings } from "../../plugins/activation/exposure-settings.ts";
import { HOME_SETTINGS } from "../../project/project-config.ts";
import { isActive, resolveKnownProviders } from "../../ticket-mode/providers/providers.ts";
import type { RefusalReads } from "../shipped-unit-texts-and-declarations.types.ts";
import { UNIT_MODES } from "../unit-asks.ts";
import type { HostConfig } from "./index.types.ts";
import { hostFileTold } from "./installed-unit-text.ts";
import { HOST_OPTIONAL_UNITS, OPTIONAL_UNITS, TUNNEL_TEMPLATE } from "./unit-inventory-tables.ts";

export function eventsRefusal(name: string, reads: RefusalReads): string | null {
  if (!Object.hasOwn(HOST_OPTIONAL_UNITS, name) || HOST_OPTIONAL_UNITS[name](reads.hostOf()?.events)) return null;
  return "host.json's `events` does not ask for it";
}

export function exposureRefusal(name: string, reads: RefusalReads): string | null {
  const declared = name === TUNNEL_TEMPLATE ? reads.hostOf() : undefined;
  if (declared === undefined || reads.exposureProvider(declared, reads.env) !== "local") return null;
  return "this host's exposure is `local`, which serves on loopback only";
}

export function keyRefusal(name: string, reads: RefusalReads): string | null {
  if (!Object.hasOwn(OPTIONAL_UNITS, name)) return null;
  return reads.keysOf().has(OPTIONAL_UNITS[name]) ? null : `the project's declaration has no \`${OPTIONAL_UNITS[name]}\` key`;
}

export function modeRefusal(name: string, reads: RefusalReads): string | null {
  const declared = Object.hasOwn(UNIT_MODES, name) ? reads.hostOf() : undefined;
  if (declared === undefined) return null;
  const mode = reads.modeOf(declared);
  return UNIT_MODES[name].includes(mode.mode) ? null : `this host's mode is \`${mode.mode}\`, which does not use it: ${mode.why}`;
}

/**
 * The exposure provider `event-tunnel.ts` would resolve on `host`, from the host file its unit is told ({@link hostFileTold}, by way of `environment`), not the installer's own. One switched off is `local`, as when the plugin is loaded.
 * `undefined` when a host file cannot be read: the unit is then shipped, and refuses by name.
 * @param host the host whose exposure is read
 * @param environment the environment the host file is told by
 */
export function exposureProviderOf(host: HostConfig, environment: NodeJS.ProcessEnv): string | undefined {
  try {
    return exposureProviderNamed(host, environment);
  } catch {
    return undefined;
  }
}

/**
 * The exposure provider of `host`, as read from its own host files.
 * @param host the host whose exposure is read
 * @param environment the environment the host file is told by
 */
function exposureProviderNamed(host: HostConfig, environment: NodeJS.ProcessEnv): string {
  const read = (named: Readonly<Record<string, string | undefined>>) => ({ providers: resolveKnownProviders(readJsonFile(hostFilePath(named, host.home))) });
  const hostFile = hostFileTold(host, hostConfigPath({ env: environment }));
  const { exposure } = exposureSettings(read, { ...environment, ATOMAUT_HOST: hostFile }, host.home).providers.blocks;
  return isActive(exposure) ? exposure.provider : "local";
}

/**
 * A host file read and parsed as JSON.
 * @param path the file to read
 */
function readJsonFile(path: string): ReturnType<typeof JSON.parse> {
  return JSON.parse(readFileSync(path, "utf8"));
}

/**
 * The top-level keys the project's declaration holds. UNREADABLE IS A THROW, never "none": an optional unit silently dropped because the file that
 * says whether to install it could not be read is the failure this module exists to refuse.
 * @param root the settings root whose project declaration is read
 * @param read the file reader
 */
export function declaredProjectKeys(root: string = HOME_SETTINGS, read: typeof readFileSync = readFileSync): Set<string> {
  const path = join(root, ".agent-org/project.json");
  try {
    const parsed = JSON.parse(String(read(path, "utf8")));
    return new Set(typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? Object.keys(parsed) : []);
  } catch (error) {
    throw new Error(`${path}: cannot tell which optional units it asks for (${(error as Error).message})`, { cause: error });
  }
}
