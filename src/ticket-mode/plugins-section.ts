// @ts-check
/**
 * This file imports nothing and uses no Node API: `ui-server.ts` serves it to the browser as it is, with the types stripped.
 * A state is always said in words, never by colour alone.
 */

/** The plugin concerns the page lists, in its order, and what each is called on the page. */
export const CONCERNS = [
  { concern: "tracker", title: "Tracker", group: "Tracker" },
  { concern: "codeHost", title: "Code host", group: "Code host" },
  { concern: "publisher", title: "Publisher", group: "Publisher" },
  { concern: "reviewer", title: "Reviewer", group: "Reviewer" },
  { concern: "exposure", title: "Exposure", group: "Exposure" },
  { concern: "messaging", title: "Messaging", group: null },
] as const;

/** The groups of the Settings page's rows that the Plugins section draws under their concern, once it has been read. */
export const PLUGIN_GROUPS: readonly string[] = CONCERNS.flatMap(({ group }) => (group === null ? [] : [group]));

/**
 * The concern a group of rows belongs to, or null for a group the Plugins section does not draw.
 * @param group the group's name, as a row of the Settings page names it
 */
export const concernOfGroup = (group: string): string | null => CONCERNS.find((entry) => entry.group === group)?.concern ?? null;

/** What the controls are called. */
export const CONTROL_LABEL = { install: "Install", enable: "Enable", disable: "Disable", uninstall: "Uninstall", configure: "Configure" } as const;

export type ControlName = keyof typeof CONTROL_LABEL;

/** The part of a plugin's entry the page's words read. */
export type Described = Readonly<{ name: string; version: string; contract: string; state: string; where: string; description: string }>;

/**
 * A plugin's row in words: its name, version, contract version and state.
 * @param plugin the plugin's entry, as `GET /api/plugins` answers it
 */
export const rowWords = (plugin: Described): string => `${plugin.name}. Version ${plugin.version}. Contract ${plugin.contract}. State: ${plugin.state}.`;

/**
 * A row the Plugins section does not draw as a setting: the plugin and `enabled` lines, which the state and the controls show.
 * @param key the row's key
 */
export const isProviderLine = (key: string): boolean => /^tickets\.providers\.[^.]+\.(?:provider|enabled)$/.test(key);

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The slice of a plugin's entry that says which settings are its own and whether it runs. */
export type Owner = Readonly<{ installed: boolean; enabled: boolean; settingKeys: readonly string[] }>;

/**
 * Whether a row of a concern's group is the settings of a plugin that is not the one in force: a setting only another plugin of the concern declares (Tailscale's tailnet ports while
 * `local` runs). It does not matter now, as an alias that is not set does not: the page hides it, and a search still finds it. A row no plugin declares (an old key, a row-mode key) is the
 * concern's, and is always drawn.
 * @param plugins the entries of the concern's plugins, each with the settings it declares
 * @param key the row's key
 */
export function ofAnotherPlugin(plugins: readonly Owner[], key: string): boolean {
  const owners = plugins.filter(({ settingKeys }) => settingKeys.some((pattern) => keyMatches(pattern, key)));
  return owners.length > 0 && !owners.some(({ installed, enabled }) => installed || enabled);
}

/**
 * Whether a row's key is one a schema key stands for: its `<name>` takes one segment, and a list's `[]` takes the same marker the row carries.
 * @param pattern a schema key, with its `<name>` marks
 * @param key the row's key
 */
export function keyMatches(pattern: string, key: string): boolean {
  const source = pattern.split(/(<[a-z]+>)/).map((part, index) => (index % 2 === 1 ? "[^.]+" : escaped(part))).join("");
  return new RegExp(`^${source}$`).test(key);
}

/**
 * The words a concern with no plugin running shows: the sentence, then how to add or enable one.
 * @param empty the sentence, and the commands that add or enable a plugin
 */
export const emptyWords = (empty: Readonly<{ text: string; commands: readonly string[] }>): string => `${empty.text}. ${empty.commands.length === 0 ? "" : `Run ${empty.commands.join(" or ")}.`}`.trim();

/**
 * The controls a row draws as buttons, in order: every one the entry offers, `configure` last.
 * @param offered the controls the plugin's entry offers
 */
export const controlsOf = (offered: readonly ControlName[]): readonly ControlName[] => [...offered.filter((name) => name !== "configure"), ...offered.filter((name) => name === "configure")];

/**
 * What the page says an action did: the sentence the action answered, then when it is in force.
 * @param done the sentence the action answered, and the lines saying when it is in force
 */
export const outcomeWords = (done: Readonly<{ said: string; inForce: readonly string[] }>): string => [done.said, ...done.inForce].join(". ").replace(/\.\./g, ".");

/** The words over a plugin's secrets: where a field takes one, and that a saved one is never shown again; else the command that sets it. */
export const SECRET_WORDS = "A secret saved here is stored on the instance's machine and never shown again. Where there is no field, set it with the command below, then run `atomaut doctor`.";
