// @ts-check
import type { BlockReport } from "../ticket-mode/providers/setting-reads.types.ts";
import type { CatalogPlugin } from "./manifest.ts";

/** Where a secret goes: a file or a Keychain service, as the setting holds or defaults it (a path may start `~`), and whether the setting already holds it. */
export type SecretPlace = Readonly<{ kind: "path" | "keychain"; place: string; held: boolean }>;

/** Why the page does not take a secret, as a sentence that ends in what to do instead. */
export type NotEntered = Readonly<{ why: string }>;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * The place a command template names for a file that holds none: `x` of `{value|x}`, or null.
 * @param template the setting's set command, when it has one
 */
export const fallbackOf = (template: string | undefined): string | null => /\{value\|([^}]+)\}/.exec(template ?? "")?.[1] ?? null;

/**
 * The settings before the last dot that share `setting`'s parent and are secrets too (`key.keychain` for `key.path`).
 * @param plugin the plugin whose settings are searched
 * @param setting the dotted setting whose siblings are wanted
 */
const siblingsOf = (plugin: CatalogPlugin, setting: string): readonly string[] => {
  const at = setting.lastIndexOf(".");
  if (at === -1) return [];
  const parent = setting.slice(0, at + 1);
  return Object.entries(plugin.settings).filter(([name, entry]) => name !== setting && name.startsWith(parent) && entry.secret !== undefined).map(([name]) => name);
};

/**
 * Where the page stores `setting` of `plugin`, or why it does not take it. The instance's store asks again when a value arrives, on the files as they are then, so a field drawn from an older
 * read is never trusted. A setting whose sibling holds the plugin's source is not taken, since the plugin would never read it there.
 * @param plugin the plugin the setting belongs to
 * @param setting the setting the secret is typed for
 * @param options the configuration read and the machine it is on
 * @param options.report the place the plugin is configured in as the reader found it; a setting is held only while it names this plugin
 * @param options.platform the platform the machine runs on, `darwin` for a Mac
 */
export function secretPlace(plugin: CatalogPlugin, setting: string, options: { report: BlockReport; platform: string }): SecretPlace | NotEntered {
  const { report, platform } = options;
  const entry = plugin.settings[setting];
  const command = entry?.setCommand === undefined ? "" : `: set it with \`${entry.setCommand}\``;
  if (entry?.secret === undefined) return { why: `${plugin.name} has no secret named ${setting}` };
  if (entry.enter !== "token") return { why: `${setting} of ${plugin.name} is not typed on this page${command}` };
  if (entry.secret === "keychain" && platform !== "darwin") return { why: `${setting} of ${plugin.name} is a macOS Keychain service, and this machine is not a Mac` };
  return heldOrFallbackPlace({ plugin, setting, report, kind: entry.secret, setCommand: entry.setCommand, command });
}

function heldOrFallbackPlace({ plugin, setting, report, kind, setCommand, command }: Readonly<{ plugin: CatalogPlugin; setting: string; report: BlockReport; kind: SecretPlace["kind"]; setCommand: string | undefined; command: string }>): SecretPlace | NotEntered {
  const named = report.provider === plugin.name;
  const held = named ? heldValue(setting, report) : undefined;
  if (typeof held === "string" && held !== "") return { kind, place: held, held: true };
  const reads = named ? siblingsOf(plugin, setting).find((sibling) => heldValue(sibling, report) !== undefined) : undefined;
  if (reads !== undefined) return { why: `${plugin.name} reads its secret from ${reads}, not ${setting}` };
  const fallback = fallbackOf(setCommand);
  if (fallback === null) return { why: `${setting} of ${plugin.name} names no place for the secret${command}` };
  return { kind, place: fallback, held: false };
}

/**
 * The value a setting of a plugin holds in the block: a dotted name (`key.path`) is read inside the setting before the dot. A name with a `<placeholder>` is not one setting, so it has none.
 * @param name the setting's name, dotted for a part of a setting
 * @param report the block the plugin is configured in, as the reader found it
 */
export function heldValue(name: string, report: BlockReport): unknown {
  if (name.includes("<")) return undefined;
  const [first, ...inside] = name.split(".");
  return inside.reduce<unknown>((value, part) => (isObject(value) ? value[part] : undefined), report.settings[first]?.value);
}

/**
 * The setting a save writes to point the plugin at the place, when the file named none: a part of a setting (`key.path`) is written as its whole (`key: { "path": … }`), which is the
 * shape the plugin reads and the one key the page's writer takes for it. `key` is its schema key.
 * @param plugin the plugin whose settings hold the setting's schema key
 * @param setting the setting the place is written to, dotted for a part of a setting
 * @param place the file path or Keychain service the plugin reads the secret from
 */
export function pointerOf(plugin: CatalogPlugin, setting: string, place: string): Readonly<{ setting: string; value: unknown; key: string }> {
  const at = setting.lastIndexOf(".");
  const whole = at === -1 ? setting : setting.slice(0, at);
  const value = at === -1 ? place : { [setting.slice(at + 1)]: place };
  return { setting: whole, value, key: plugin.settings[whole]?.key ?? plugin.settings[setting].key };
}

export const isPlace = (found: SecretPlace | NotEntered): found is SecretPlace => "place" in found;
