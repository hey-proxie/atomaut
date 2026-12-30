// @ts-check
/** What the files say of one key: the keys an entry stands for, the state and source of each, and whether it matters now. It imports no reader. */
import type { SchemaEntry } from "../../config-schema/config-schema.types.ts";
import { isObject,valueAt } from "../json-value.ts";
import type { Source, State, ViewInput } from "../settings-view.types.ts";
import type { InUseRequest,ParentAbsentRequest, ReadOfRequest, SourceRequest, StateRequest } from "./key-state.types.ts";

/**
 * The file a section's rows come from, for the source word of a key that is set.
 * @param entry the schema entry of the key
 */
export const fileOf = (entry: SchemaEntry): Source => (entry.file === "project.json" ? "project.json" : "host.json");

/**
 * Whether the entry's parent block is absent with no value of its own, so a child of it is not set
 * whatever the entry's own default says.
 *
 * @param seams the entry, the page's input and the key's path in its file
 * @param seams.entry the schema entry whose row is made
 * @param seams.input the page's input, whose entries name the parents
 * @param seams.root the object a key is read from in its file
 * @param seams.path the key's segments in its file
 * @returns whether the parent is absent and holds no value
 */
export function isParentAbsentOf({ entry, input, root, path }: ParentAbsentRequest): boolean {
  const parentKey = path.slice(0, -1).join(".");
  const parent = input.entries.find((candidate) => candidate.file === entry.file && candidate.key === parentKey);
  return parent !== undefined && parent.absent === "unset" && valueAt(root, path.slice(0, -1)) === undefined;
}

/**
 * The state a key's row shows: from its value when the file holds it, else `enabled` for a key in force
 * through an old one, else `not set` for a child of an absent parent, else the schema's word for absent.
 *
 * @param seams the entry, its value and the readings that decide the state
 * @param seams.entry the schema entry whose row is made
 * @param seams.value the value the file holds, when it holds one
 * @param seams.set whether the file holds the key
 * @param seams.aliased whether the key is in force through an old one
 * @param seams.parentAbsent whether the key's parent block is absent
 * @returns the state
 */
export function stateOf({ entry, value, set, aliased, parentAbsent }: StateRequest): State {
  if (set) return stateWhenSet(entry, value);
  if (aliased) return "enabled";
  if (parentAbsent) return "not set";
  return stateWhenAbsent(entry);
}

/**
 * The source a key's row shows: the file the entry lives in for a key the file holds or holds through an
 * old one, else the built-in default.
 *
 * @param seams the entry and the readings that decide the source
 * @param seams.entry the schema entry whose row is made
 * @param seams.set whether the file holds the key
 * @param seams.aliased whether the key is in force through an old one
 * @returns the source
 */
export function sourceOf({ entry, set, aliased }: SourceRequest): Source {
  return set || aliased ? fileOf(entry) : "built-in default";
}

/**
 * Whether an old key is read: it is set, and its new key is not declared only by a plugin the host does
 * not name (A11-447: Linear's `tickets.linearKey` on a GitHub Issues host), and doctor --fix has nothing
 * to move it to.
 *
 * @param seams the entry, the input and whether the old key is set
 * @param seams.entry the schema entry whose row is made
 * @param seams.input the page's input, whose `otherPlugins` name the plugins the host declares
 * @param seams.set whether the file holds the key
 * @returns whether the key is read
 */
export function isReadOf({ entry, input, set }: ReadOfRequest): boolean {
  return set && (entry.aliasOf === undefined || !(input.otherPlugins?.has(entry.aliasOf) ?? false));
}

/**
 * Whether a key matters now in its row: a read key does, and so does a key no alias replaces and the host
 * names, or one `isInUseOf` says matters.
 *
 * @param seams the entry, the input, the key and whether it is read
 * @param seams.entry the schema entry whose row is made
 * @param seams.input the page's input, whose `otherPlugins` name the plugins the host declares
 * @param seams.key the key the row is for
 * @param seams.root the object a key is read from in its file
 * @param seams.read whether the key is read
 * @returns whether the key matters now
 */
export function isInUseOfRow({ entry, input, key, root, read }: InUseRequest): boolean {
  return read || (entry.aliasOf === undefined && !(input.otherPlugins?.has(entry.key) ?? false) && isInUseOf(entry, key, root));
}

/**
 * The state of a key the file holds: `disabled` for a switch that is false, else `enabled`.
 * @param entry the schema entry of the key
 * @param value the value the file holds
 */
function stateWhenSet(entry: SchemaEntry, value: unknown): State {
  return value === false && entry.switch === true ? "disabled" : "enabled";
}

/**
 * The state of a key the file does not hold, from its schema entry.
 * @param entry the schema entry of the key
 */
function stateWhenAbsent(entry: SchemaEntry): State {
  if (entry.absent === "off") return "disabled";
  return entry.absent === "default" ? "default" : "not set";
}

/**
 * Whether a key matters now. A role's App fields (`appId`, `keyPath`, ...) matter only while the role's `mode` is `github-apps`; the role itself and its `mode` always do.
 * @param entry the schema entry of the key
 * @param key the key to check
 * @param root the object the key is read from in its file
 */
function isInUseOf(entry: SchemaEntry, key: string, root: Readonly<Record<string, unknown>>): boolean {
  const names = entry.key.split(".");
  const role = names.indexOf("<role>");
  const suffix = names.slice(role + 1).join(".");
  if (role === -1 || suffix === "" || suffix === "mode") return true;
  return valueAt(root, [...key.split(".").slice(0, role + 1), "mode"]) === "github-apps";
}

/**
 * A provider's key in a block the file does not hold, when one of the block's old keys is set: the old key still sets it until `doctor --fix` moves it.
 * @param entry the schema entry of the key
 * @param input the page's input
 */
export function isSetByAliases(entry: SchemaEntry, input: ViewInput): boolean {
  if (!entry.key.startsWith("tickets.providers.") || !entry.key.endsWith(".provider")) return false;
  const block = entry.key.slice(0, -".provider".length);
  if (valueAt(fileRoot(entry, input), block.split(".")) !== undefined) return false;
  return input.entries.some((candidate) => candidate.aliasOf?.startsWith(`${block}.`) && isAnyKeySet(candidate, input));
}

/**
 * Whether the file holds any key an entry stands for.
 * @param entry the schema entry to check
 * @param input the page's input
 */
function isAnyKeySet(entry: SchemaEntry, input: ViewInput): boolean {
  const root = fileRoot(entry, input);
  return concreteKeys(entry.key, root).some((key) => valueAt(root, key.split(".")) !== undefined);
}

/**
 * The keys an entry stands for: its `<name>` segments are filled from the keys the file holds at that place.
 * @param key the entry's key, with its `<name>` segments
 * @param root the object the keys are read from in its file
 */
export function concreteKeys(key: string, root: Readonly<Record<string, unknown>> | null): string[] {
  const segments = key.split(".");
  const at = segments.findIndex((segment) => /^<[a-z]+>$/.test(segment));
  if (at === -1) return [key];
  const parent = valueAt(root, segments.slice(0, at));
  if (!isObject(parent)) return [];
  return Object.keys(parent).flatMap((name) => concreteKeys(segments.map((segment, i) => (i === at ? name : segment)).join("."), root));
}

/**
 * The object a key is read from in its file: the whole project file, or the whole host file, which a ticket key is read from too.
 * @param entry the schema entry of the key
 * @param input the page's input, whose sections hold the files
 */
export function fileRoot(entry: SchemaEntry, input: ViewInput): Readonly<Record<string, unknown>> {
  if (entry.file === "project.json") return input.project.raw ?? {};
  return input.host.raw ?? {};
}
