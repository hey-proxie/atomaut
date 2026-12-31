// @ts-check
/** Which schema entry a dotted key names, and the path it sets in the file, the plugin keys `atomaut plugin` may write among them. */
import { defaultSchema } from "../../../plugins/schema.ts";
import type { SchemaEntry } from "../../config-schema/config-schema.types.ts";
import type { EditFile, EditOptions } from "../settings-edit.types.ts";
import { SettingsEditRefusalError } from "./file-reading.ts";
import type { Editable, EditableEdit, KeyPattern,ResolvedEntry } from "./key-entry.types.ts";

const PLACEHOLDER = /^<[a-z]+>$/;

/** A plugin's block, or one of its top-level keys: `provider`, `enabled` or a setting. The only keys `atomaut plugin` may write that the page may not. */
const PLUGIN_KEY = /^tickets\.providers\.(?:tracker|codeHost|publish|reviewer|exposure)(?:\.[A-Za-z]+)?$/;

/** The `tickets.messaging` key of a ticket-only host's host file, or one of its top-level keys (HEY-102): the messaging of a host with no project. Written by `atomaut plugin` only. */
const HOST_MESSAGING_KEY = /^tickets\.messaging(?:\.[A-Za-z]+)?$/;

/** The `messaging` key of a project's declaration, or one of its top-level keys: `provider`, `enabled` or a setting of the messaging plugin (A11-162). Written by `atomaut plugin` only. */
const MESSAGING_KEY = /^messaging(?:\.[A-Za-z]+)?$/;

/** The edit a plugin key has for the CLI: its own when the page may edit it, else a JSON value read when the board starts. */
const PLUGIN_EDIT: EditableEdit = { editable: true, input: "json", applies: "board" };

/** The edit a messaging key has: the listener and the watcher read the project's declaration when they start, and they are units. */
const MESSAGING_EDIT: EditableEdit = { editable: true, input: "json", applies: "unit", unit: "the units that run messaging:listen and messaging:watch" };

/** The edit the plugin `key` has for the CLI: a messaging key's (the project's `messaging`, or the host file's `tickets.messaging`) is read by the units, any other plugin key by the board. */
const editOfPluginKey = (key: string): EditableEdit => (MESSAGING_KEY.test(key) || HOST_MESSAGING_KEY.test(key) ? MESSAGING_EDIT : PLUGIN_EDIT);

/**
 * An entry for a plugin key the schema does not describe (a bundled plugin's own setting), so the CLI can write it.
 * @param key the plugin key
 * @param file the file the key is in
 */
const pluginEntry = (key: string, file: EditFile): SchemaEntry => ({ key, file, group: file === "project.json" ? "Project" : "Machine", type: "a JSON value", absent: "unset", default: null,
  explanation: "A setting of an atomaut plugin.", breaks: "The reader refuses a value its plugin does not take, by name.", edit: editOfPluginKey(key) });

/**
 * The schema entry a change's key names, and the path it sets in the file, with a `<name>` filled from the key. A key may match two entries (`routing.guidance.<route>`
 * and its `.what`, since a name may hold dots): the one with the longer literal part is the one it names. A plugin key the page keeps read-only is writable when
 * `options.plugins` is set.
 * @param options the file locations and whether plugin keys may be written
 * @param file the file the key is in
 * @param key the dotted key a change names
 */
export function resolve(options: EditOptions, file: EditFile, key: string): ResolvedEntry {
  const matched = matchingEntries(file, key);
  const isForPlugin = options.plugins === true && ((file === "host.json" && (PLUGIN_KEY.test(key) || HOST_MESSAGING_KEY.test(key))) || (file === "project.json" && MESSAGING_KEY.test(key)));
  const best = matched[0] ?? (isForPlugin ? { entry: pluginEntry(key, file), literal: 0, name: "" } : undefined);
  if (best === undefined) throw new SettingsEditRefusalError(`${key} is not a key this page describes in ${file}`);
  if (!best.entry.edit.editable) {
    if (!isForPlugin) throw new SettingsEditRefusalError(`${key} cannot be changed from this page: ${best.entry.edit.why}`);
    return { entry: { ...best.entry, edit: editOfPluginKey(key) } as Editable, path: key.split(".") };
  }
  return { entry: best.entry as Editable, path: pathOf(best.entry.key, best.name, key) };
}

function matchingEntries(file: EditFile, key: string) {
  return defaultSchema().filter((entry) => entry.file === file).flatMap((entry) => {
    const { pattern, literal } = patternOf(entry.key);
    const match = pattern.exec(key);
    return match === null ? [] : { entry, literal, name: match[1] };
  }).toSorted((a, b) => b.literal - a.literal);
}

function pathOf(schemaKey: string, name: string, key: string): string[] {
  const segments = schemaKey.split(".");
  const at = segments.findIndex((segment) => PLACEHOLDER.test(segment));
  return at === -1 ? key.split(".") : [...segments.slice(0, at), name, ...segments.slice(at + 1)];
}

/**
 * A schema key as a pattern over a dotted key, its `<name>` taking any text, and the length of its literal part (to prefer the more exact of two).
 * @param schemaKey the key as the schema writes it
 */
function patternOf(schemaKey: string): KeyPattern {
  const segments = schemaKey.split(".");
  const source = segments.map((segment) => (PLACEHOLDER.test(segment) ? "(.+)" : RegExp.escape(segment))).join(String.raw`\.`);
  return { pattern: new RegExp(`^${source}$`), literal: segments.filter((segment) => !PLACEHOLDER.test(segment)).join("").length };
}

/**
 * The schema entry that describes `key` in `file`, the more exact of two that match, or undefined when none does: what `restoreBackup` and `atomaut mcp`'s `config` read a key's `applies` and `secret` from.
 * @param file the file the key is in
 * @param key the dotted key
 */
export function describedEntry(file: EditFile, key: string): SchemaEntry | undefined {
  return defaultSchema().filter((entry) => entry.file === file && patternOf(entry.key).pattern.test(key)).toSorted((a, b) => patternOf(b.key).literal - patternOf(a.key).literal)[0];
}
