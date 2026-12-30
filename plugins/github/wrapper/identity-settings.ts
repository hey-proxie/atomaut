import type { HostPlace, RoleIdentity, WrapperInputs } from "../../../src/plugins/contracts/code-host.ts";
import type { PluginSettings } from "../../../src/plugins/manifest/module.types.ts";
import { GITHUB_ROLES } from "../app-token/roles.ts";
import type { RoleApp } from "./identity-settings.types.ts";

/**
 * The wrapper's inputs, from the plugin's settings (`identity`, `gh`) and the host's place. The accounts' folders are empty text when the settings name none, which only a doctor row reads.
 *
 * @param settings the plugin's settings
 * @param place the host's place
 */
export function inputsOfSettings(settings: PluginSettings, place: HostPlace): WrapperInputs {
  const identity = typeof settings.identity === "object" && settings.identity !== null ? settings.identity as Record<string, unknown> : {};
  const gh = typeof settings.gh === "object" && settings.gh !== null ? settings.gh as Record<string, unknown> : {};
  const folder = (name: string): string => (typeof gh[name] === "string" ? gh[name] as string : "");
  return { place, accounts: { workers: folder("workers"), leads: folder("leads") }, identity: Object.fromEntries(GITHUB_ROLES.map((role) => [role, roleIdentityOf(identity[role])])) };
}

/**
 * One role's identity as a plugin's settings hold it, read leniently: the host file's reader has already refused what is malformed, so an entry that is not an App is the person's account.
 *
 * @param raw the settings entry of one role
 */
function roleIdentityOf(raw: unknown): RoleIdentity {
  const entry = typeof raw === "object" && raw !== null ? raw as Record<string, unknown> : {};
  const appId = settingText(entry, "appId");
  const keyPath = settingText(entry, "keyPath");
  if (appId === undefined || keyPath === undefined || entry.mode !== "github-apps") return { mode: "user-accounts" };
  const installationId = settingText(entry, "installationId");
  const slug = settingText(entry, "slug");
  return { mode: "github-apps", appId, keyPath, ...(installationId !== undefined && { installationId }), ...(slug !== undefined && { slug }) };
}

function settingText(entry: Record<string, unknown>, name: string): string | undefined {
  const value = entry[name];
  if (Number.isSafeInteger(value)) return String(value);
  return typeof value === "string" && value !== "" ? value : undefined;
}

/**
 * One role's identity as the settings declare it: an App, or the person's account when the settings name none.
 *
 * @param settings the plugin's settings
 * @param role the role whose identity is read
 */
export function identityOfRole(settings: PluginSettings, role: string): RoleIdentity {
  const identity = typeof settings.identity === "object" && settings.identity !== null ? settings.identity as Record<string, unknown> : {};
  return roleIdentityOf(identity[role]);
}

/**
 * The Apps the settings declare, by role, in the wrapper's order: what a doctor row mints for even where no wrapper is installed (a ticket-only host).
 *
 * @param settings the plugin's settings
 */
export function appsOfSettings(settings: PluginSettings): readonly RoleApp[] {
  const identity = typeof settings.identity === "object" && settings.identity !== null ? settings.identity as Record<string, unknown> : {};
  return GITHUB_ROLES.flatMap((role) => {
    const app = roleIdentityOf(identity[role]);
    return app.mode === "github-apps" ? { role, app } : [];
  });
}
