/**
 * How the code host's block is read: its directories (`gh`: where the workers' and the leads' checkouts are, and the leads' header and workspaces), and any setting of it through the provider blocks (A11-144).
 * A leaf: it imports the field readers of `declaration-fields.ts` and the provider blocks of `ticket-mode/`.
 */
import { resolveProviders } from "../ticket-mode/providers/providers.ts";
import type { Setting } from "../ticket-mode/providers/setting-reads.types.ts";
import { TicketSettingsRefusalError } from "../ticket-mode/settings/settings-refusal.ts";
import { sayUnknownSettings } from "../ticket-mode/settings/unknown-setting-notice.ts";
import type { SayUnknown } from "../ticket-mode/settings/unknown-setting-notice.types.ts";
import { knownHostFile } from "../ticket-mode/settings/unknown-settings.ts";
import type { GhDirectories, LeadsWorkspace, LeadsWorkspaceEntry, SettingOfKnownOptions } from "./code-host-reading.types.ts";
import { describe, HostConfigRefusalError, isObject, requiredList, requiredObject, requiredPath, requiredString } from "./declaration-fields.ts";

/**
 * @param host the declaration's parsed object
 * @param source the file the value came from
 * @returns the code host's directories
 */
export function readGh(host: Record<string, unknown>, source: string): GhDirectories {
  const { value, at } = codeHostSetting(host, "gh", source);
  const gh = requiredObject(value, at, source);
  const header = readLeadsHeader(gh, at, source);
  const workspaces = readLeadsWorkspaces(gh, at, source);
  return {
    workers: requiredPath({ from: gh, name: "workers", at: `${at}.`, source }),
    leads: requiredPath({ from: gh, name: "leads", at: `${at}.`, source }),
    leadsHeader: header,
    leadsWorkspaces: workspaces,
  };
}

/**
 * @param gh the `gh` block
 * @param at the path to the block, for refusals
 * @param source the file the value came from
 * @returns the lines of the workspaces file's header, each a string
 */
function readLeadsHeader(gh: Record<string, unknown>, at: string, source: string): string[] {
  return requiredList({ from: gh, name: "leadsHeader", at: `${at}.`, source }).map((line, index) => {
    if (typeof line !== "string") throw new HostConfigRefusalError(`${at}.leadsHeader[${index}]`, `it must be a string, not ${describe(line)}`, { source });
    return line;
  });
}

/**
 * @param gh the `gh` block
 * @param at the path to the block, for refusals
 * @param source the file the value came from
 * @returns the workspaces the leads are written to
 */
function readLeadsWorkspaces(gh: Record<string, unknown>, at: string, source: string): LeadsWorkspace[] {
  return requiredList({ from: gh, name: "leadsWorkspaces", at: `${at}.`, source }).map((entry, index) => readLeadsWorkspace({ entry, index, at, source }));
}

/**
 * @param field the entry, its index in the list, the path to the block, and the file the value came from
 * @param field.entry the workspace as written
 * @param field.index the entry's index in the list
 * @param field.at the path to the block, for refusals
 * @param field.source the file the value came from
 * @returns the workspace
 */
function readLeadsWorkspace({ entry, index, at, source }: LeadsWorkspaceEntry): LeadsWorkspace {
  const entryAt = `${at}.leadsWorkspaces[${index}].`;
  const workspace = requiredObject(entry, `${at}.leadsWorkspaces[${index}]`, source);
  const id = requiredString({ from: workspace, name: "id", at: entryAt, source });
  if (!/^\S+$/.test(id)) throw new HostConfigRefusalError(`${entryAt}id`, `it must be one word, not ${JSON.stringify(id)}`, { source });
  return { id, role: requiredString({ from: workspace, name: "role", at: entryAt, source }) };
}

/**
 * {@link codeHostSetting}, saying the settings of the block this version does not know, which are ignored (HEY-399), with `say`.
 * @param say says the ignored settings
 */
export const codeHostSettingSaying = (say: SayUnknown) => (host: Record<string, unknown>, name: "gh" | "identity", source: string): Setting => {
  const tickets = isObject(host.tickets) ? host.tickets : {};
  const providers = isObject(tickets.providers) ? { codeHost: tickets.providers.codeHost } : undefined;
  return settingOfKnown({ gh: host.gh, github: host.github, tickets: { providers } }, { name, source, say });
};

/**
 * A code host setting, read through the provider blocks (A11-144): `tickets.providers.codeHost` first, then the top-level key it still stands for, which
 * the strict reader accepts for one release. A refusal the blocks raise is raised here under the same field, so it names the key the value came from.
 * Only the code host's block is read, so a ticket setting this reader does not take cannot refuse a host file that machine runs without ticket mode.
 * @param host the declaration's parsed object
 * @param name the setting to read, `gh` or `identity`
 * @param source the file the value came from
 */
export const codeHostSetting = codeHostSettingSaying(sayUnknownSettings);

/** The setting `name` of the known part of `host`, with a refusal raised as the declaration's of `source`, and the ignored settings said with `say`. */
function settingOfKnown(host: unknown, { name, source, say }: SettingOfKnownOptions): Setting {
  try {
    return codeHostSettingIn(saidKnown(host, say), name);
  } catch (error) {
    if (error instanceof TicketSettingsRefusalError) throw new HostConfigRefusalError(error.field, error.reason, { source });
    throw error;
  }
}

const codeHostSettingIn = (host: unknown, name: "gh" | "identity"): Setting => resolveProviders(host).blocks.codeHost.settings[name] ?? { value: undefined, at: name };

/** The known part of `host`, having said the rest with `say`. */
function saidKnown(host: unknown, say: SayUnknown): unknown {
  const known = knownHostFile(host);
  say(known.unknown);
  return known.host;
}
