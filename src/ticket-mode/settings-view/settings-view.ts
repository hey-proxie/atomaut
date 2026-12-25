// @ts-check
/**
 * module: what the Settings page draws, decided from the schema and what the readers returned, with no file read and no browser
 *
 * THE PAGE DRAWS WHAT THIS RETURNS. Every rule the page's words follow is here, so it is tested without a browser: which state a key is in
 * (`enabled`, `disabled`, `not set` or `default`, always as words, never colour alone), where its value comes from, which keys a refused file takes
 * with it, and how a secret is shown. A secret is never shown: a key file or a secret path shows its path and whether the file exists.
 *
 * THE INPUT IS READ BY THE CALLER (`settings-read.ts`): each file's parsed object, the message each reader refused it with, the saved choices, the
 * queue's number of workers and the plugin install record. This module imports no reader, so a ticket-only machine with no project loads it.
 */
import type { Group } from "../config-schema/config-schema.ts";
import type { ChoicePart, File, Input, SchemaEntry } from "../config-schema/config-schema.types.ts";
import { inForceOf } from "../config-schema/config-schema.ts";
/** The order the page draws its sections in: the three providers the chairman sees first, then the rest, with the machine's plumbing last (A11-146). */
export const PAGE_ORDER: readonly Group[] = ["Tracker", "Exposure", "Code host", "Publisher", "Reviewer", "Conventions plugin", "Workers", "Events", "Project", "Machine"];
import type { PluginState } from "../plugin-settings/plugins.types.ts";
import type { ContractRow } from "../plugin-settings/plugin-contract.types.ts";
import { isObject, valueAt } from "./json-value.ts";
import { pluginLines, type PluginLine, wordsOf } from "./plugin-and-connector-words.ts";
import { rawOf, showValue } from "./value-words.ts";

export type { PluginLine } from "./plugin-and-connector-words.ts";
export type Section = Readonly<{ file: string; raw: Readonly<Record<string, unknown>> | null; refusal: string | null }>;
export type ViewInput = Readonly<{
  entries: readonly SchemaEntry[];
  host: Section;
  tickets: Section;
  project: Section;
  /** Notes the page says plainly, not as errors: such as that the machine declares no project. */
  notes: readonly string[];
  choice: Readonly<{ saved: Readonly<Partial<Record<ChoicePart, string>>>; host: Readonly<{ writerModel?: string; writerEffort?: string }> }>;
  queue: Readonly<{ max: number; source: "queue.json" | "host.json" | "built-in default" }>;
  plugins: Readonly<{ readable: boolean; plugins: readonly PluginState[] }>;
  /** The contract rows of the plugins and host keys, one per mismatch. Returned in the view; drawing them is not this module's. */
  contract?: readonly ContractRow[];
  exists: (path: string) => boolean;
  /** The keys only a plugin the host does not name declares (A11-447), such as a second tracker's: drawn as not in use. Absent is none. */
  otherPlugins?: ReadonlySet<string>;
}>;

export type State = "enabled" | "disabled" | "not set" | "default";
export type Source = "host.json" | "project.json" | "choice.json" | "queue.json" | "built-in default";
/** A row as the schema and the files make it, before `settingsPageOf` says which page it is drawn on. */
type Unplaced = Readonly<{ key: string; file: File; group: Group; value: string; state: State; source: Source; explanation: string; breaks: string; depth: number; secret: boolean;
  input: Input | null; raw: string | null; editable: boolean; why: string | null; alias: string | null;
  /** What the key is when its file does not hold it, in the schema's words, or null for a key with no default; and, for a key the page changes, when a change is in force. */
  default: string | null; inForce: string | null;
  /** Whether the key matters to the host now: an old key matters only while it is set, and an App's field of a role that does not use an App only while the role uses one. The page hides the rest, and a search still finds them. */
  inUse: boolean;
  /** The row this one sits inside, for a key of a role (`identity.<role>`) or of the routing gh: the page nests it under that row. Null at the top of a section. */
  nest: string | null }>;
/** The three pages Settings is split into: which model and effort each kind of work runs on, how the workers run, and the machine they run on (A11-200). */
export type SettingsPage = "models" | "workers" | "machine";
/**
 * A row: what the key says in words, and, for a key the page may change, the kind of input that changes it (`input`) and its value as that input takes it (`raw`).
 * `editable` says the page changes the key in place; `why` says, for a key that is not, why not (null when it is editable). `alias` replaces the value text of
 * an old key that is set: where its new key is, and that `atomaut doctor --fix` moves it there. `page` is the page of the split the row is drawn on.
 */
export type Row = Unplaced & Readonly<{ page: SettingsPage }>;
export type View = Readonly<{
  groups: readonly Readonly<{ group: Group; rows: readonly Row[] }>[];
  refusals: readonly Readonly<{ file: string; message: string }>[];
  notes: readonly string[];
  plugins: readonly PluginLine[];
  contract: readonly ContractRow[];
  words: readonly string[];
}>;

/**
 * Whether the last segment of a key is `model` or `effort`.
 * @param key the key to check
 */
const namesModelOrEffort = (key: string): boolean => ["model", "effort"].includes(key.slice(key.lastIndexOf(".") + 1));

/** The built-in value of each choice, which applies when `choice.json` names none. */
const CHOICE_BUILT_IN: Readonly<Record<ChoicePart, string>> = { model: "opus", effort: "high", planModel: "opus", planEffort: "high", writerModel: "opus", writerEffort: "high" };

/** Which section reads a host.json key: ticket mode reads its block and the few top-level keys it shares with the board. */
const TICKET_READ = /^(tickets(\.|$)|clones(\.|$)|stateDir$|binDir$)/;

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

/** The reason a choice or the number of workers is changed by the controls below the sections, not in place. */
const CONTROLS_ABOVE = "changed with the controls below the sections, not in place";

/**
 * The file a section's rows come from, for the source word of a key that is set.
 * @param entry the schema entry of the key
 */
const fileOf = (entry: SchemaEntry): Source => (entry.file === "project.json" ? "project.json" : "host.json");

/** The marker a list's element keys carry in the schema: `tickets.deny[].pattern` is `pattern` of each rule in `tickets.deny`. */
const ELEMENT = "[].";

/** The value a provider shows while only its old key sets it, until `doctor --fix` moves that key. */
const ALIASED_VALUE = "set by aliases";

/**
 * The settings page's view: each group's rows in the page's order, the refused files and what they say, the notes, the plugins, and the words of the connectors and deny rules.
 * Every group is drawn in the page's order, even one with no rows: the plugins and connectors are drawn in one of them, and the page skips the rest when empty.
 * @param input the page's input
 */
export function settingsView(input: ViewInput): View {
  const sections = [input.host, input.tickets, input.project];
  const refusals = sections.flatMap((section) => (section.refusal === null ? [] : [{ file: section.file, message: section.refusal }]));
  const rows = rowsOfEntries(input);
  const groups = PAGE_ORDER.map((group) => ({ group, rows: rows.filter((row) => row.group === group).map((row): Row => ({ ...row, page: settingsPageOf(row) })) }));
  return { groups, refusals, notes: input.notes, plugins: pluginLines(input.plugins), contract: input.contract ?? [], words: wordsOf(input.tickets.refusal === null ? input.tickets.raw : null) };
}

/**
 * The rows of every schema entry the page draws, in the schema's order. A list's element keys (`tickets.deny[].pattern`) are shown under their list, by `elementRows`, never on their own.
 * @param input the page's input
 */
function rowsOfEntries(input: ViewInput): Unplaced[] {
  return input.entries.flatMap((entry): Unplaced[] => {
    if (entry.key.includes("[]")) return [];
    if (entry.file === "choice.json") return [choiceRow(entry, input)];
    const section = sectionOf(entry, input);
    if (section.refusal !== null || section.raw === null) return [];
    if (entry.key === "tickets.max") return [queueRow(entry, input)];
    return rowsOf(entry, input);
  });
}

/**
 * The page's queue line: the number of workers, and which file it came from.
 * @param entry the schema entry of the workers' number
 * @param input the page's input, whose queue holds the number
 */
function queueRow(entry: SchemaEntry, input: ViewInput): Unplaced {
  const { max, source } = input.queue;
  return { key: entry.key, file: entry.file, group: entry.group, value: String(max), state: source === "built-in default" ? "default" : "enabled", source,
    explanation: entry.explanation, breaks: entry.breaks, depth: 0, secret: false, input: null, raw: null, editable: false, why: CONTROLS_ABOVE, alias: null, default: entry.default, inForce: null, inUse: true, nest: null };
}

/**
 * A choice the page's controls change: the saved one, else the host file's writer value, else the built-in one.
 * @param entry the schema entry of the choice
 * @param input the page's input, whose choices hold the saved and the host values
 */
function choiceRow(entry: SchemaEntry, input: ViewInput): Unplaced {
  const part = entry.key as ChoicePart;
  const saved = input.choice.saved[part];
  const hostValue = part === "writerModel" || part === "writerEffort" ? input.choice.host[part] : undefined;
  const base = { key: entry.key, file: entry.file, group: entry.group, explanation: entry.explanation, breaks: entry.breaks, depth: 0, secret: false, input: null, raw: null,
    editable: false, why: CONTROLS_ABOVE, alias: null, default: entry.default, inForce: null, inUse: true, nest: null };
  if (saved !== undefined) return { ...base, value: saved, state: "enabled", source: "choice.json" };
  if (hostValue !== undefined) return { ...base, value: hostValue, state: "default", source: "host.json" };
  return { ...base, value: CHOICE_BUILT_IN[part], state: "default", source: "built-in default" };
}

/**
 * The rows of one schema entry, for each key it stands for in the file, each followed by its list's element rows.
 * @param entry the schema entry whose rows are made
 * @param input the page's input
 */
function rowsOf(entry: SchemaEntry, input: ViewInput): Unplaced[] {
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
function rowsOfKey({ entry, input, root, key }: { entry: SchemaEntry; input: ViewInput; root: Readonly<Record<string, unknown>>; key: string; }): Unplaced[] {
  const path = key.split(".");
  const value = valueAt(root, path);
  const set = value !== undefined;
  const aliased = !set && setByAliases(entry, input);
  const parentAbsent = parentAbsentOf({ entry, input, root, path });
  const state = stateOf({ entry, value, set, aliased, parentAbsent });
  const read = readOf({ entry, input, set });
  const row = rowOfKey({ entry, input, root, key, path, value, set, aliased, state, read });
  return [row, ...(Array.isArray(value) ? elementRows({ parent: entry, key, items: value, state }, input) : [])];
}

function rowOfKey({ entry, input, root, key, path, value, set, aliased, state, read }: { entry: SchemaEntry; input: ViewInput; root: Readonly<Record<string, unknown>>; key: string; path: string[]; value: unknown; set: boolean; aliased: boolean; state: State; read: boolean; }): Unplaced {
  const source = sourceOf({ entry, set, aliased });
  const shown = shownOf({ entry, input, key, root, path, value, set, aliased, state });
  return { key, file: entry.file, group: entry.group, value: shown, state, source, explanation: entry.explanation, breaks: entry.breaks, depth: path.length - 1, secret: entry.secret !== undefined,
    ...editOf(entry), raw: set ? rawOf(value) : null, alias: read ? aliasText(entry, key) : null, inUse: inUseOfRow({ entry, input, key, root, read }), nest: nestOf(key) };
}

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
function parentAbsentOf({ entry, input, root, path }: { entry: SchemaEntry; input: ViewInput; root: Readonly<Record<string, unknown>>; path: string[]; }): boolean {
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
function stateOf({ entry, value, set, aliased, parentAbsent }: { entry: SchemaEntry; value: unknown; set: boolean; aliased: boolean; parentAbsent: boolean; }): State {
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
function sourceOf({ entry, set, aliased }: { entry: SchemaEntry; set: boolean; aliased: boolean; }): Source {
  return set || aliased ? fileOf(entry) : "built-in default";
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
function shownOf({ entry, input, key, root, path, value, set, aliased, state }: { entry: SchemaEntry; input: ViewInput; key: string; root: Readonly<Record<string, unknown>>; path: string[]; value: unknown; set: boolean; aliased: boolean; state: State; }): string {
  if (!set) return aliased ? ALIASED_VALUE : absentValue(entry, state);
  const roleRow = /^(?:tickets\.providers\.codeHost|github)\.identity\.[^.]+$/.test(key);
  return roleRow ? roleValue(root, path) : showValue({ key, value }, entry, input.exists);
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
function readOf({ entry, input, set }: { entry: SchemaEntry; input: ViewInput; set: boolean; }): boolean {
  return set && !(entry.aliasOf !== undefined && (input.otherPlugins?.has(entry.aliasOf) ?? false));
}

/**
 * Whether a key matters now in its row: a read key does, and so does a key no alias replaces and the host
 * names, or one `inUseOf` says matters.
 *
 * @param seams the entry, the input, the key and whether it is read
 * @param seams.entry the schema entry whose row is made
 * @param seams.input the page's input, whose `otherPlugins` name the plugins the host declares
 * @param seams.key the key the row is for
 * @param seams.root the object a key is read from in its file
 * @param seams.read whether the key is read
 * @returns whether the key matters now
 */
function inUseOfRow({ entry, input, key, root, read }: { entry: SchemaEntry; input: ViewInput; key: string; root: Readonly<Record<string, unknown>>; read: boolean; }): boolean {
  return read || (entry.aliasOf === undefined && !(input.otherPlugins?.has(entry.key) ?? false) && inUseOf(entry, key, root));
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
function elementRows({ parent, key, items, state }: Readonly<{ parent: SchemaEntry; key: string; items: readonly unknown[]; state: State }>, input: ViewInput): Unplaced[] {
  const prefix = `${parent.key}${ELEMENT}`;
  return input.entries
    .filter((entry) => entry.file === parent.file && entry.key.startsWith(prefix) && !entry.key.slice(prefix.length).includes("."))
    .map((entry) => elementRow({ entry, key, items, state, prefix }, input));
}

function elementRow({ entry, key, items, state, prefix }: { entry: SchemaEntry; key: string; items: readonly unknown[]; state: State; prefix: string; }, input: ViewInput): Unplaced {
  const field = entry.key.slice(prefix.length);
  const fieldKey = `${key}${ELEMENT}${field}`;
  const values = items.filter(isObject).map((item) => (item[field] === undefined ? "not set" : showValue({ key: fieldKey, value: item[field] }, entry, input.exists)));
  return { key: fieldKey, file: entry.file, group: entry.group, value: values.join("; ") || "none", state, source: fileOf(entry), explanation: entry.explanation,
    breaks: entry.breaks, depth: key.split(".").length, secret: entry.secret !== undefined, input: null, raw: null, editable: false, why: whyOf(entry) ?? "a list is changed as a whole", default: null, inForce: null,
    alias: items.length > 0 ? aliasText(entry, fieldKey) : null, inUse: entry.aliasOf === undefined || items.length > 0, nest: nestOf(fieldKey) };
}

/**
 * The state of a key the file holds: `disabled` for a switch that is false, else `enabled`.
 * @param entry the schema entry of the key
 * @param value the value the file holds
 */
function stateWhenSet(entry: SchemaEntry, value: unknown): State {
  return entry.switch === true && value === false ? "disabled" : "enabled";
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
function inUseOf(entry: SchemaEntry, key: string, root: Readonly<Record<string, unknown>>): boolean {
  const names = entry.key.split(".");
  const role = names.indexOf("<role>");
  const suffix = names.slice(role + 1).join(".");
  if (role === -1 || suffix === "" || suffix === "mode") return true;
  return valueAt(root, [...key.split(".").slice(0, role + 1), "mode"]) === "github-apps";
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
 * The keys an entry stands for: its `<name>` segments are filled from the keys the file holds at that place.
 * @param key the entry's key, with its `<name>` segments
 * @param root the object the keys are read from in its file
 */
function concreteKeys(key: string, root: Readonly<Record<string, unknown>> | null): string[] {
  const segments = key.split(".");
  const at = segments.findIndex((segment) => /^<[a-z]+>$/.test(segment));
  if (at === -1) return [key];
  const parent = valueAt(root, segments.slice(0, at));
  if (!isObject(parent)) return [];
  return Object.keys(parent).flatMap((name) => concreteKeys(segments.map((segment, i) => (i === at ? name : segment)).join("."), root));
}

/**
 * A provider's key in a block the file does not hold, when one of the block's old keys is set: the old key still sets it until `doctor --fix` moves it.
 * @param entry the schema entry of the key
 * @param input the page's input
 */
function setByAliases(entry: SchemaEntry, input: ViewInput): boolean {
  if (!entry.key.startsWith("tickets.providers.") || !entry.key.endsWith(".provider")) return false;
  const block = entry.key.slice(0, -".provider".length);
  if (valueAt(fileRoot(entry, input), block.split(".")) !== undefined) return false;
  return input.entries.some((candidate) => candidate.aliasOf?.startsWith(`${block}.`) && anyKeySet(candidate, input));
}

/**
 * Whether the file holds any key an entry stands for.
 * @param entry the schema entry to check
 * @param input the page's input
 */
function anyKeySet(entry: SchemaEntry, input: ViewInput): boolean {
  const root = fileRoot(entry, input);
  return concreteKeys(entry.key, root).some((key) => valueAt(root, key.split(".")) !== undefined);
}

/**
 * The value an absent key shows: its built-in default when it has one.
 * @param entry the schema entry of the key
 * @param state the state the row shows
 */
function absentValue(entry: SchemaEntry, state: State): string {
  return state === "default" ? (entry.default ?? "not set") : "not set";
}

function sectionOf(entry: SchemaEntry, input: ViewInput): Section {
  if (entry.file === "project.json") return input.project;
  return TICKET_READ.test(entry.key) ? input.tickets : input.host;
}

/**
 * The page of the split a row is on, first match wins: a model or an effort (a `choice.json` row, or a host-file key whose last segment is `model` or `effort`) is Models; the
 * `Workers` group is Workers; everything else is Machine, which takes the groups the design boards place no key of (Tracker, Exposure, Code host, Publisher, Reviewer, Events and
 * Project) because each sits beside Conventions plugin or Machine in `PAGE_ORDER`.
 *
 * @param seams the key, the file and the group of the row
 * @param seams.key the key of the row
 * @param seams.file the file the row is read from
 * @param seams.group the group the row is drawn in
 * @returns the page
 */
export function settingsPageOf({ key, file, group }: Pick<Unplaced, "key" | "file" | "group">): SettingsPage {
  const onModelsPage = file === "choice.json" || (file === "host.json" && namesModelOrEffort(key));
  if (onModelsPage) return "models";
  return group === "Workers" ? "workers" : "machine";
}

/**
 * The object a key is read from in its file: the whole project file, or the whole host file, which a ticket key is read from too.
 * @param entry the schema entry of the key
 * @param input the page's input, whose sections hold the files
 */
function fileRoot(entry: SchemaEntry, input: ViewInput): Readonly<Record<string, unknown>> {
  if (entry.file === "project.json") return input.project.raw ?? {};
  return input.host.raw ?? {};
}
