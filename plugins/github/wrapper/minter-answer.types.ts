import type { RoleIdentity } from "../../../src/plugins/contracts/code-host.ts";

/** The permissions an App installation holds, with its slug and URL, as GitHub answers the minting probe. */
export type InstallationPermissions = Readonly<{ permissions: Readonly<Record<string, string>>; appSlug: string | null; htmlUrl: string | null }>;

/** One role of the wrapper with its App, as the minting probe is asked about it. */
export type ProbeRole = { role: string; app: Extract<RoleIdentity, { mode: "github-apps" }> };

/** The reason a permissions read or mint failed. */
export type PermissionFailure = Readonly<{ failure: string }>;

/** The fields of a permissions answer, each read as it came. */
export type PermissionsReading = { permissions?: unknown; appSlug?: unknown; htmlUrl?: unknown };
