// @ts-check
/** The rows of one schema entry: a row for each key it stands for, with the words it shows, and a list's element rows. It imports no reader. */
import { inForceOf } from "../../config-schema/config-schema.ts";
import type { SchemaEntry } from "../../config-schema/config-schema.types.ts";
import { isObject,valueAt } from "../json-value.ts";
import type { State,Unplaced, ViewInput } from "../settings-view.types.ts";
import { rawOf, showValue } from "../value-words.ts";
import type { ElementRowRequest,ElementRowsParent, RowOfKeyRequest, RowsOfKeyRequest, ShownOfRequest } from "./key-rows.types.ts";
import { concreteKeys, fileOf,fileRoot, isInUseOfRow, isParentAbsentOf, isReadOf, isSetByAliases, sourceOf, stateOf } from "./key-state.ts";

/**
 * How the page may change a key: its input, whether it is changed in place, and, when it is not, why.
 * @param entry the schema entry of the key
 */
const editOf = (entry: SchemaEntry): Pick<Unplaced, "input" | "editable" | "why" | "default" | "inForce"> =>
  (entry.edit.editable
    ? { input: entry.edit.input, editable: true, why: null, default: entry.default, inForce: inForceOf(entry.edit, entry.edit.applies) }
    : { input: null, editable: false, why: entry.edit.why, default: entry.default, inForce: null });

/**
 * Why a key is not changed in place, from its schema entry, and null for a key that is.
 * @param entry the schema entry of the key
 */
const whyOf = (entry: SchemaEntry): string | null => (entry.edit.editable ? null : entry.edit.why);

/** The marker a list's element keys carry in the schema: `tickets.deny[].pattern` is `pattern` of each rule in `tickets.deny`. */
const ELEMENT = "[].";

/** The value a provider shows while only its old key sets it, until `doctor --fix` moves that key. */
const ALIASED_VALUE = "set by aliases";

/**
 * The rows of one schema entry, for each key it stands for in the file, each followed by its list's element rows.
 * @param entry the schema entry whose rows are made
 * @param input the page's input
 */
export function rowsOf(entry: SchemaEntry, input: ViewInput): Unplaced[] {
  const root = fileRoot(entry, input);
  const rows: Unplaced[] = [];
  for (const key of concreteKeys(entry.key, root)) rows.push(...rowsOfKey({ entry, input, root, key }));
  return rows;
}

/**
 * The row of one key an entry stands for, followed by the element rows of its list when the file holds one.
 *
 * @param seams the entry, the page's input, the object the key is read from and the key
 * @param seams.entry the schema entry the key stands for
 * @param seams.input the page's input
 * @param seams.root the object the key is read from in its file
 * @param seams.key the key the rows are for
 * @returns the row of the key, then its element rows
 */
function rowsOfKey({ entry, input, root, key }: RowsOfKeyRequest): Unplaced[] {
  const path = key.split(".");
  const value = valueAt(root, path);
  const isSet = value !== undefined;
  const isAliased = !isSet && isSetByAliases(entry, input);
  const isParentAbsent = isParentAbsentOf({ entry, input, root, path });
  const state = stateOf({ entry, value, set: isSet, aliased: isAliased, parentAbsent: isParentAbsent });
  const isRead = isReadOf({ entry, input, set: isSet });
  const row = rowOfKey({ entry, input, root, key, path, value, set: isSet, aliased: isAliased, state, read: isRead });
  return [row, ...(Array.isArray(value) ? elementRows({ parent: entry, key, items: value, state }, input) : [])];
}

function rowOfKey({ entry, input, root, key, path, value, set, aliased, state, read }: RowOfKeyRequest): Unplaced {
  const source = sourceOf({ entry, set, aliased });
  const shown = shownOf({ entry, input, key, root, path, value, set, aliased, state });
  return { key, file: entry.file, group: entry.group, value: shown, state, source, explanation: entry.explanation, breaks: entry.breaks, depth: path.length - 1, secret: entry.secret !== undefined,
    ...editOf(entry), raw: set ? rawOf(value) : null, alias: read ? aliasText(entry, key) : null, inUse: isInUseOfRow({ entry, input, key, root, read }), nest: nestOf(key) };
}

/**
 * What a key's row shows as its value: the role's value for a role row, else the entry's value when the
 * file holds it, else the alias or the absence.
 *
 * @param seams the entry, the input, the key and its readings
 * @param seams.entry the schema entry whose row is made
 * @param seams.input the page's input, whose `exists` a secret path is asked of
 * @param seams.key the key the row is for
 * @param seams.root the object a key is read from in its file
 * @param seams.path the key's segments in its file
 * @param seams.value the value the file holds, when it holds one
 * @param seams.set whether the file holds the key
 * @param seams.aliased whether the key is in force through an old one
 * @param seams.state the state the row shows
 * @returns the value the row shows
 */
function shownOf({ entry, input, key, root, path, value, set, aliased, state }: ShownOfRequest): string {
  if (!set) return aliased ? ALIASED_VALUE : absentValue(entry, state);
  const isRoleRow = /^(?:tickets\.providers\.codeHost|github)\.identity\.[^.]+$/.test(key);
  return isRoleRow ? roleValue(root, path) : showValue({ key, value }, entry, input.exists);
}

/**
 * The text an old key shows in place of its value: its new key, with the names its `<name>` segments carry in this key, and the command that moves it.
 * @param entry the schema entry of the key
 * @param key the key the text is for
 */
function aliasText(entry: SchemaEntry, key: string): string | null {
  if (entry.aliasOf === undefined) return null;
  const shown = key.split(".");
  const names = entry.key.split(".");
  const target = entry.aliasOf.split(".").map((segment) => (/^<[a-z]+>$/.test(segment) ? shown[names.indexOf(segment)] : segment)).join(".");
  return `Alias of ${target}: run atomaut doctor --fix`;
}

/**
 * The row a key sits inside: a role's keys inside the role, and the routing gh's keys inside `gh`. Null for a key that sits at the top of its section.
 * @param key the key of the row
 */
function nestOf(key: string): string | null {
  const role = /^((?:tickets\.providers\.codeHost|github)\.identity\.[^.]+)\..+/.exec(key);
  if (role) return role[1];
  const routing = /^((?:tickets\.providers\.codeHost\.)?gh)\..+/.exec(key);
  return routing ? routing[1] : null;
}

/**
 * The element rows of a list: each `key[].field` entry shows its field of every item, in the list's order.
 *
 * @param seams the list's schema entry, its key, its items and its state
 * @param seams.parent the schema entry of the list
 * @param seams.key the key of the list
 * @param seams.items the items the file holds for the list
 * @param seams.state the state of the list
 * @param input the page's input
 * @returns the element rows
 */
function elementRows({ parent, key, items, state }: ElementRowsParent, input: ViewInput): Unplaced[] {
  const prefix = `${parent.key}${ELEMENT}`;
  return input.entries
    .filter((entry) => entry.file === parent.file && entry.key.startsWith(prefix) && !entry.key.slice(prefix.length).includes("."))
    .map((entry) => elementRow({ entry, key, items, state, prefix }, input));
}

function elementRow({ entry, key, items, state, prefix }: ElementRowRequest, input: ViewInput): Unplaced {
  const field = entry.key.slice(prefix.length);
  const fieldKey = `${key}${ELEMENT}${field}`;
  const values = items.filter(isObject).map((item) => (item[field] === undefined ? "not set" : showValue({ key: fieldKey, value: item[field] }, entry, input.exists)));
  return { key: fieldKey, file: entry.file, group: entry.group, value: values.join("; ") || "none", state, source: fileOf(entry), explanation: entry.explanation,
    breaks: entry.breaks, depth: key.split(".").length, secret: entry.secret !== undefined, input: null, raw: null, editable: false, why: whyOf(entry) ?? "a list is changed as a whole", default: null, inForce: null,
    alias: items.length > 0 ? aliasText(entry, fieldKey) : null, inUse: entry.aliasOf === undefined || items.length > 0, nest: nestOf(fieldKey) };
}

/**
 * A role's row shows its mode, which is what a person reads of the role; the role's other keys sit inside it.
 * @param root the object the role is read from in its file
 * @param path the role's segments in its file
 */
function roleValue(root: Readonly<Record<string, unknown>>, path: readonly string[]): string {
  const mode = valueAt(root, [...path, "mode"]);
  return typeof mode === "string" ? mode : "user-accounts";
}

/**
 * The value an absent key shows: its built-in default when it has one.
 * @param entry the schema entry of the key
 * @param state the state the row shows
 */
function absentValue(entry: SchemaEntry, state: State): string {
  return state === "default" ? (entry.default ?? "not set") : "not set";
}
