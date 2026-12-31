// @ts-check
import { GITHUB_ROLES, homeHostConfig, HostConfigRefusalError, roleIdentity, stateEntryPath } from "../../host/host-config.ts";
import type { HostConfig } from "../../host/host-config.types.ts";
import type { HostPlace, RoleIdentity, WrapperInputs } from "../contracts/code-host.ts";
import type { HostPlaceReading } from "../manifest/doctor.types.ts";
import type { HostConfigReader } from "./host-place.types.ts";

/**
 * What the wrapper is rendered from for a host: its place, its accounts' folders and every role's identity.
 * A plugin cannot import the host file's reader (ADR 0001), so core reads these facts and hands them over; the accounts' folders and identities are settings the reader has already checked.
 * @param host the host's config, as the host file reader gives it
 */
export function wrapperInputsOf(host: Readonly<HostConfig>): WrapperInputs {
  const identity = Object.fromEntries(GITHUB_ROLES.map((role): [string, RoleIdentity] => [role, roleIdentity(host, role)]));
  return { place: hostPlaceOf(host), accounts: { workers: host.gh.workers, leads: host.gh.leads }, identity };
}

/**
 * The place of a host. The state directory's entries are where `stateEntryPath` puts them for that host, not for the process's environment.
 * @param host the host's config
 */
export function hostPlaceOf(host: Readonly<HostConfig>): HostPlace {
  const primary = host.projects.find((project) => project.id === host.primary);
  if (primary === undefined) throw new HostConfigRefusalError("primary", `\`${host.primary}\` is not one of \`projects\``, { source: "host.json" });
  return { binDir: host.binDir, tool: host.tool, checkout: primary.checkout, stateEntry: (name) => stateEntryPath(name, { host, home: host.home, env: {} }) };
}

/**
 * The place of the host this process runs on, or why there is none. A host that cannot be read is `unreadable`, never an empty place.
 * @param read the host reader, which a test replaces
 */
export async function readHostPlace(read: HostConfigReader = homeHostConfig): Promise<HostPlaceReading> {
  try {
    return { kind: "place", place: hostPlaceOf(read()) };
  } catch (error) {
    return { kind: "unreadable", reason: String((error as Error)?.message ?? error).split("\n", 1)[0] };
  }
}

