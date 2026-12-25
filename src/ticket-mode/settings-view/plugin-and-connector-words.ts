/**
 * What the plugins' installs say of a worker's session, and what the connector and deny rules of the tickets file say, in words, for the Settings page.
 */
import type { PluginInstall, PluginState } from "../plugin-settings/plugins.types.ts";
import { isObject } from "./json-value.ts";

export type PluginLine = Readonly<{ plugin: string; installed: string; loads: string }>;

/**
 * Each plugin's installs and whether a worker's session loads it, in words. An unreadable record is not checked, never loaded.
 * @param plugins the plugins, and whether the install record can be read
 */
export function pluginLines(plugins: Readonly<{ readable: boolean; plugins: readonly PluginState[] }>): PluginLine[] {
  return plugins.plugins.map(({ plugin, installs, loads, why }) => {
    const installed = installs.length === 0 ? "not installed" : installs.map((install) => (install.scope === "user" ? "installed for every folder" : `installed for the folder ${install.projectPath ?? "another folder"}`)).join("; ");
    const loadsText = plugins.readable ? loadsWords(plugin, { loads, why, installs }) : "not checked: Claude Code's install record cannot be read";
    return { plugin, installed, loads: loadsText };
  });
}

/**
 * Whether a worker's session loads a plugin, in words; `null` is an entry this page does not know, so it is not checked. A plugin installed only for
 * one folder is not said to be missing from every worker: a worker starts in its own ticket's folder, which this page does not know, so it says where
 * the install is and that only a worker there gets it.
 * @param plugin the plugin's name
 * @param seams what the install record says of the plugin
 * @param seams.loads whether a worker's session loads it, or `null` for an entry this page does not know
 * @param seams.why the reason a session does not load it
 * @param seams.installs the installs of the plugin
 */
function loadsWords(plugin: string, { loads, why, installs }: Readonly<{ loads: boolean | null; why: string | null; installs: readonly PluginInstall[] }>): string {
  if (loads === null) return "not checked: its entry in the install record is not one this page knows";
  if (loads) return "a worker's session loads it";
  const onlyFolders = installs.length > 0 && installs.every((install) => install.scope === "project");
  const fix = `install it for every folder with \`claude plugin install ${plugin} --scope user\`.`;
  if (onlyFolders) return `only a worker in ${installs.map((install) => install.projectPath ?? "another folder").join(", ")} loads it; to load it for every worker, ${fix}`;
  return `a worker's session does not load it: ${why ?? ""}`;
}

/**
 * The connector's name, as the text between its `^mcp__` and the next `__`, or the pattern as written when it has none.
 * @param pattern the connector pattern as the tickets file writes it
 */
const connectorName = (pattern: string): string => /^\^mcp__(.+?)__/.exec(pattern)?.[1] ?? "named by the pattern";

/**
 * Each connector and deny rule in plain words: which tools a worker may call, and which commands it is refused, and why.
 * @param tickets the tickets file's object, or null when it is refused or absent
 */
export function wordsOf(tickets: Readonly<Record<string, unknown>> | null): string[] {
  if (tickets === null) return [];
  const connectors = Array.isArray(tickets.connectors) ? tickets.connectors.filter((p): p is string => typeof p === "string") : [];
  const denies = Array.isArray(tickets.deny) ? tickets.deny.filter(isObject) : [];
  const publish = isObject(tickets.publish) && Array.isArray(tickets.publish.connectors) ? tickets.publish.connectors.filter((p): p is string => typeof p === "string") : [];
  return [
    ...connectors.map((pattern) => `A worker may call any tool of the connector \`${connectorName(pattern)}\` whose name matches \`${pattern}\`.`),
    ...denies.map((rule) => `A command matching \`${String(rule.pattern)}\` is refused, because ${String(rule.reason)}.`),
    ...publish.map((pattern) => `The publish run may call any tool of the connector \`${connectorName(pattern)}\` whose name matches \`${pattern}\`.`),
  ];
}
