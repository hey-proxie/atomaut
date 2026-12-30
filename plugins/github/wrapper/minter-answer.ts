import { fileURLToPath } from "node:url";

import type { PluginDependencies } from "../../../src/plugins/manifest.ts";
import type { InstallationPermissions, PermissionFailure, PermissionsReading } from "./minter-answer.types.ts";

/** How long a mint probe may run. */
export const MINT_PROBE_MS = 30_000;

/** The minter this plugin ships, for a host that installs no wrapper to name one (a ticket-only host). */
export const MINTER = fileURLToPath(new URL("../app-token.ts", import.meta.url));

/** Why the minter that answered `result` failed: the first line it printed, or its exit status. */
export function minterReason(result: ReturnType<PluginDependencies["exec"]>): string {
  return result.stderr.split("\n").find((line) => line.trim() !== "") ?? `the minter exited ${result.status}`;
}

/** The permissions the minter printed on `stdout`, or why they cannot be read from it. */
export function printedPermissions(stdout: string): InstallationPermissions | PermissionFailure {
  try {
    return permissionsIn(JSON.parse(stdout));
  } catch {
    return { failure: "the minter printed something that is not JSON" };
  }
}

/** The installation's permissions, slug and page in what the minter printed, `read`, or why it holds none. */
function permissionsIn(read: PermissionsReading): InstallationPermissions | PermissionFailure {
  if (typeof read.permissions !== "object" || read.permissions === null) return { failure: "the minter printed no permissions" };
  return { permissions: read.permissions as Record<string, string>, appSlug: typeof read.appSlug === "string" ? read.appSlug : null, htmlUrl: typeof read.htmlUrl === "string" ? read.htmlUrl : null };
}
