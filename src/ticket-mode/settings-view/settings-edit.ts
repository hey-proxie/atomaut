// @ts-check
/** A secret's contents are never read: a key file is named by its path, and `exists` is a stat, not a read. */
import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, fsyncSync, openSync, closeSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { inForceOf } from "../config-schema/config-schema.ts";
import type { Applies, SchemaEntry } from "../config-schema/config-schema.types.ts";
import { defaultSchema } from "../../plugins/schema.ts";
import { type Edit as JsonEdit, spliceJson } from "./json-edit.ts";
import { projectPathOf } from "./settings-read.ts";
import { hostLevelRefusal, type Json, messagingRefusal, projectRefusal, ticketHostMessagingRefusal, ticketsRefusal } from "./settings-verdict.ts";
import { isObject, valueAt } from "./json-value.ts";

/** The files a save may change: the machine's host file and the primary project's declaration. */
export type EditFile = "host.json" | "project.json";

/** One change to a key the schema describes: its value, or its removal, which returns the key to what its schema says it is when absent. */
export type Change = Readonly<{ key: string; value: unknown }> | Readonly<{ key: string; remove: true }>;

/** The file operations a save makes. The default is `node:fs`; a test gives one that fails a step, or counts the reads of a key file. */
export type FileSystem = Readonly<{
  readFile: (path: string) => string;
  writeFile: (path: string, text: string, mode: number) => void;
  fsync: (path: string) => void;
  copyFile: (from: string, to: string) => void;
  chmod: (path: string, mode: number) => void;
  rename: (from: string, to: string) => void;
  remove: (path: string) => void;
  exists: (path: string) => boolean;
  mode: (path: string) => number;
  realpath: (path: string) => string;
}>;

export const NODE_FS: FileSystem = {
  readFile: (path) => readFileSync(path, "utf8"),
  writeFile: (path, text, mode) => {
    writeFileSync(path, text, { mode });
    chmodSync(path, mode);
  },
  fsync: (path) => {
    const fd = openSync(path, "r+");
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  },
  copyFile: (from, to) => copyFileSync(from, to),
  chmod: (path, mode) => chmodSync(path, mode),
  rename: (from, to) => renameSync(from, to),
  remove: (path) => rmSync(path, { force: true }),
  exists: (path) => existsSync(path),
  mode: (path) => statSync(path).mode & 0o777,
  realpath: (path) => realpathSync(path),
};

export type EditOptions = Readonly<{
  /** The host file `ATOMAUT_HOST` names. */
  hostPath: string;
  /** The project's declaration, when it is not the primary's (a test's). */
  projectPath?: string;
  /** The queue file, which says whether it holds its own number of workers (`tickets.max`'s `applies`). */
  queuePath?: string;
  /**
   * `atomaut plugin`'s writes (A11-158): the page leaves a plugin's block, its `provider` and its `enabled` read-only (choosing and switching a plugin may need secrets, so
   * it goes through the CLI or onboard), and a plugin's own settings that are objects or lists. This lets the one caller that is allowed write them, and no other key.
   */
  plugins?: true;
  fs?: FileSystem;
}>;

/** A change as the page shows it: the key, what it was and what it becomes, in words, and when it is in force. */
export type ChangeShown = Readonly<{ key: string; old: string; new: string; changed: boolean; applies: Applies; inForce: string; dangerous: string | null }>;

export type Preview = Readonly<{ file: EditFile; base: string; changes: readonly ChangeShown[]; note: string | null }>;

/** Thrown for a change the readers, the schema or the file's state refuses. Its message is the one the page shows. */
export class SettingsEditRefusal extends Error {}

/** The note a project.json change carries: the file is part of the project's checkout, and the change is not committed. */
export const PROJECT_NOTE = "project.json is part of the project's checkout: this change is not committed, and until it is committed or restored the primary reports a dirty tree. The backup project.json.bak is untracked, so it does not make the tree dirty.";

type Editable = SchemaEntry & Readonly<{ edit: Extract<SchemaEntry["edit"], { editable: true }> }>;

type Located = Readonly<{ path: string; text: string }>;

type PlanRequest = Readonly<{ options: EditOptions; file: EditFile; changes: readonly Change[]; fs: FileSystem }>;

type VerdictRequest = Readonly<{ file: EditFile; text: string; path: string; hostPath: string; judge?: ((text: string, path: string) => Promise<string | null>) | undefined }>;

const PLACEHOLDER = /^<[a-z]+>$/;

/** A plugin's block, or one of its top-level keys: `provider`, `enabled` or a setting. The only keys `atomaut plugin` may write that the page may not. */
const PLUGIN_KEY = /^tickets\.providers\.(?:tracker|codeHost|publish|reviewer|exposure)(?:\.[A-Za-z]+)?$/;

/** The `tickets.messaging` key of a ticket-only host's host file, or one of its top-level keys (HEY-102): the messaging of a host with no project. Written by `atomaut plugin` only. */
const HOST_MESSAGING_KEY = /^tickets\.messaging(?:\.[A-Za-z]+)?$/;

/** The `messaging` key of a project's declaration, or one of its top-level keys: `provider`, `enabled` or a setting of the messaging plugin (A11-162). Written by `atomaut plugin` only. */
const MESSAGING_KEY = /^messaging(?:\.[A-Za-z]+)?$/;

/** The edit a plugin key has for the CLI: its own when the page may edit it, else a JSON value read when the board starts. */
const PLUGIN_EDIT: Extract<SchemaEntry["edit"], { editable: true }> = { editable: true, input: "json", applies: "board" };

/** The edit a messaging key has: the listener and the watcher read the project's declaration when they start, and they are units. */
const MESSAGING_EDIT: Extract<SchemaEntry["edit"], { editable: true }> = { editable: true, input: "json", applies: "unit", unit: "the units that run messaging:listen and messaging:watch" };

/** The edit the plugin `key` has for the CLI: a messaging key's (the project's `messaging`, or the host file's `tickets.messaging`) is read by the units, any other plugin key by the board. */
const editOfPluginKey = (key: string): Extract<SchemaEntry["edit"], { editable: true }> => (MESSAGING_KEY.test(key) || HOST_MESSAGING_KEY.test(key) ? MESSAGING_EDIT : PLUGIN_EDIT);

/**
 * An entry for a plugin key the schema does not describe (a bundled plugin's own setting), so the CLI can write it.
 * @param key the plugin key
 * @param file the file the key is in
 */
const pluginEntry = (key: string, file: EditFile): SchemaEntry => ({ key, file, group: file === "project.json" ? "Project" : "Machine", type: "a JSON value", absent: "unset", default: null,
  explanation: "A setting of an atomaut plugin.", breaks: "The reader refuses a value its plugin does not take, by name.", edit: editOfPluginKey(key) });

/**
 * What must restart for a change to a key of the exposure block that `atomaut plugin` makes (A11-162): the instance, the page and the terminal each read where the board is served, and the
 * terminal service is started on loopback or given its entry by the same command that starts the others. The Settings page keeps each entry's own words, which the plugin declares.
 */
const EXPOSURE_KEY = /^tickets\.providers\.exposure(?:\.|$)/;
const EXPOSURE_IN_FORCE = "in force after the instance, the page and the terminal restart: run `atomaut start instance`, `atomaut start ui` and `atomaut start terminal`.";

/**
 * The `base` of a file as a save checks it: what the page holds to say which text it read. Reads the file and writes nothing.
 * @param options the file locations and the file operations
 * @param file the file whose base is read
 */
export async function baseOf(options: EditOptions, file: EditFile): Promise<string> {
  const located = await locate(options, file, options.fs ?? NODE_FS);
  return createHash("sha256").update(located.text).digest("hex");
}

/**
 * The file to change, resolved to its real path, and its text. The host file is read for a project too: it says whether there is a project.
 * @param options the file locations and the file operations
 * @param file the file to locate
 * @param fs the file operations to read with
 */
async function locate(options: EditOptions, file: EditFile, fs: FileSystem): Promise<Located> {
  const hostPath = fs.realpath(options.hostPath);
  const hostText = fs.readFile(hostPath);
  if (file === "host.json") return { path: hostPath, text: hostText };
  const projectPath = await projectPathOf(options, objectOfText(hostText, options.hostPath));
  if (projectPath === null) throw new SettingsEditRefusal("this machine declares no project, so there is no project.json to change");
  const path = fs.realpath(projectPath);
  return { path, text: fs.readFile(path) };
}

/**
 * The parsed object of a file's text, or the refusal that it is not one.
 * @param text the file's text
 * @param what the file's name, for the refusal
 */
function objectOfText(text: string, what: string): Json {
  const parsed = parsedText(text, what);
  if (!isObject(parsed)) throw new SettingsEditRefusal(`${what} is not a JSON object`);
  return parsed;
}

function parsedText(text: string, what: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new SettingsEditRefusal(`${what} is not valid JSON`);
  }
}

/**
 * What a save would change, for the page to show before it asks to confirm. Writes nothing.
 * @param options the file locations and the file operations
 * @param file the file a save would change
 * @param changes the changes a save would make
 */
export async function previewEdit(options: EditOptions, file: EditFile, changes: readonly Change[]): Promise<Preview> {
  const fs = options.fs ?? NODE_FS;
  const plan = await planned({ options, file, changes, fs });
  return { file, base: plan.base, changes: plan.changes, note: file === "project.json" ? PROJECT_NOTE : null };
}

/**
 * The new text with the changes made, checked by the readers, with what each change shows. Throws the refusal the page shows.
 * The readers decide on the text that would be written: the whole new text must pass, not only the changed key, since a file already refused on another field must not become one the board cannot load.
 * A dangerous key asks for its confirmation only when its value changes, since a save that leaves it as it is changes nothing it could break.
 * @param request the file locations, the file to change, the changes to make and the file operations a save makes
 */
async function planned(request: PlanRequest) {
  const { options, file, changes, fs } = request;
  if (changes.length === 0) throw new SettingsEditRefusal("name a change to save");
  const located = await locate(options, file, fs);
  const current = objectOfText(located.text, located.path);
  const resolved = changes.map((change) => resolvedChange(request, current, change));
  const next = spliceJson(located.text, resolved.map((r) => r.edit));
  const refusal = await verdictOf({ file, text: next, path: located.path, hostPath: options.hostPath, judge: options.plugins === true ? (file === "project.json" ? messagingRefusal : ticketHostMessagingRefusal) : undefined });
  if (refusal !== null) throw new SettingsEditRefusal(refusal);
  return { ...located, base: createHash("sha256").update(located.text).digest("hex"), next, changes: resolved.map((r) => r.shown), dangerous: resolved.filter((r) => r.shown.dangerous !== null && r.shown.changed) };
}

function resolvedChange(request: PlanRequest, current: Json, change: Change) {
  const { options, file, fs } = request;
  const { entry, path } = resolve(options, file, change.key);
  const applies: Applies = entry.key === "tickets.max" && queueOwnsMax(options, fs) ? "none" : entry.edit.applies;
  const edit: JsonEdit = "remove" in change ? { path, remove: true } : { path, value: change.value };
  const was = valueAt(current, path);
  const changed = "remove" in change ? was !== undefined : !isDeepStrictEqual(was, change.value);
  const shown: ChangeShown = { key: change.key, old: wordsOf(entry, was, fs), new: "remove" in change ? removedWords(entry) : wordsOf(entry, change.value, fs),
    changed, applies, inForce: options.plugins === true && EXPOSURE_KEY.test(change.key) ? EXPOSURE_IN_FORCE : inForceOf(entry.edit, applies), dangerous: entry.edit.dangerous ?? null };
  return { change, edit, shown };
}

/**
 * The schema entry a change's key names, and the path it sets in the file, with a `<name>` filled from the key. A key may match two entries (`routing.guidance.<route>`
 * and its `.what`, since a name may hold dots): the one with the longer literal part is the one it names. A plugin key the page keeps read-only is writable when
 * `options.plugins` is set.
 * @param options the file locations and whether plugin keys may be written
 * @param file the file the key is in
 * @param key the dotted key a change names
 */
function resolve(options: EditOptions, file: EditFile, key: string): Readonly<{ entry: Editable; path: readonly string[] }> {
  const matched = matchingEntries(file, key);
  const forPlugin = options.plugins === true && ((file === "host.json" && (PLUGIN_KEY.test(key) || HOST_MESSAGING_KEY.test(key))) || (file === "project.json" && MESSAGING_KEY.test(key)));
  const best = matched[0] ?? (forPlugin ? { entry: pluginEntry(key, file), literal: 0, name: "" } : undefined);
  if (best === undefined) throw new SettingsEditRefusal(`${key} is not a key this page describes in ${file}`);
  if (!best.entry.edit.editable) {
    if (!forPlugin) throw new SettingsEditRefusal(`${key} cannot be changed from this page: ${best.entry.edit.why}`);
    return { entry: { ...best.entry, edit: editOfPluginKey(key) } as Editable, path: key.split(".") };
  }
  return { entry: best.entry as Editable, path: pathOf(best.entry.key, best.name, key) };
}

function matchingEntries(file: EditFile, key: string) {
  return defaultSchema().filter((entry) => entry.file === file).flatMap((entry) => {
    const { pattern, literal } = patternOf(entry.key);
    const match = pattern.exec(key);
    return match === null ? [] : [{ entry, literal, name: match[1] }];
  }).sort((a, b) => b.literal - a.literal);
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
function patternOf(schemaKey: string): Readonly<{ pattern: RegExp; literal: number }> {
  const segments = schemaKey.split(".");
  const source = segments.map((segment) => (PLACEHOLDER.test(segment) ? "(.+)" : segment.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))).join("\\.");
  return { pattern: new RegExp(`^${source}$`), literal: segments.filter((segment) => !PLACEHOLDER.test(segment)).join("").length };
}

/**
 * A value as the page shows it, in words: a secret path with whether its file exists, never what the file holds.
 * @param entry the schema entry the value belongs to
 * @param value the value to show
 * @param fs the file operations, for whether a secret's file exists
 */
function wordsOf(entry: SchemaEntry, value: unknown, fs: FileSystem): string {
  if (value === undefined) return "not set";
  if (entry.secret === "path" && typeof value === "string") return `${value} (the file ${fs.exists(value) ? "exists" : "is missing"})`;
  if (typeof value === "string") return value;
  return JSON.stringify(value);
}

/**
 * What a removed key becomes, as its schema says a missing key means.
 * @param entry the schema entry of the removed key
 */
function removedWords(entry: SchemaEntry): string {
  if (entry.absent === "default") return `the built-in default: ${entry.default ?? "none"}`;
  return entry.absent === "off" ? "off, as the key is absent" : "not set, as the key is absent";
}

/**
 * Whether the queue file holds its own number of workers: then `tickets.max` is not in force at all.
 * @param options the file locations, including the queue file
 * @param fs the file operations to read with
 */
function queueOwnsMax(options: EditOptions, fs: FileSystem): boolean {
  if (options.queuePath === undefined || !fs.exists(options.queuePath)) return false;
  return queueFileSetsMax(fs, options.queuePath);
}

function queueFileSetsMax(fs: FileSystem, queuePath: string): boolean {
  try {
    return typeof objectOfText(fs.readFile(queuePath), "the queue").max === "number";
  } catch {
    return false;
  }
}

/**
 * The readers' verdict on a file's text, as the page shows it: null when they accept it. The messaging key (the project's `messaging`, or a ticket-only host's `tickets.messaging`, HEY-102) is judged only for `atomaut plugin`,
 * which writes it: the page never touched it, and a key it left alone does not refuse its other saves.
 * @param request the file the text is for, the text as it would be written, the file's path, the host file's path, and the check for the messaging key, which returns the refusal or null when it accepts the text
 */
async function verdictOf(request: VerdictRequest): Promise<string | null> {
  const { file, text, path, hostPath, judge = async () => null } = request;
  if (file === "project.json") return (await projectRefusal(text, path)) ?? judge(text, path);
  const host = objectOfText(text, hostPath);
  return (await hostLevelRefusal(text, hostPath, host)) ?? ticketsRefusal(host) ?? judge(text, path);
}

/**
 * A save: the preview again, with the file's `base` and the dangerous keys named, then the backup and the replacement. It is refused when the file changed since the page read it, or a dangerous key is not confirmed, so no script skips the page's second step.
 * @param options the file locations and the file operations
 * @param file the file to change
 * @param request the changes to save and the answer to them
 * @param request.changes the changes to save
 * @param request.answer the file's base as the page read it, and the dangerous keys it confirmed
 */
export async function saveEdit(options: EditOptions, file: EditFile, request: Readonly<{ changes: readonly Change[]; answer: Readonly<{ base: string; confirmed?: readonly string[] }> }>): Promise<Readonly<{ file: EditFile; changes: readonly ChangeShown[]; backup: string; note: string | null }>> {
  const { changes, answer } = request;
  const fs = options.fs ?? NODE_FS;
  const plan = await planned({ options, file, changes, fs });
  if (answer.base !== plan.base) throw new SettingsEditRefusal("the file changed since you looked: read it again");
  const confirmed = answer.confirmed ?? [];
  for (const { shown } of plan.dangerous) {
    if (!confirmed.includes(shown.key)) throw new SettingsEditRefusal(`${shown.key} is dangerous and needs a second confirmation that names it. It can break this: ${shown.dangerous}`);
  }
  const backup = replaceWhole(fs, plan.path, plan.next);
  return { file, changes: plan.changes, backup, note: file === "project.json" ? PROJECT_NOTE : null };
}

/**
 * A doctor repair's write to the project's declaration (HEY-8), which `options` locate, of a key the Settings page describes none of: the edits `edits` asks for of the file as it reads now, checked by its
 * reader, then the backup and the replacement. Answers the backup's path, or null when `edits` asks for none. THROWS what the reader refuses, and writes nothing then.
 */
export async function editProjectDeclaration(options: EditOptions, edits: (project: Readonly<Record<string, unknown>>) => readonly JsonEdit[]): Promise<string | null> {
  const fs = options.fs ?? NODE_FS;
  const located = await locate(options, "project.json", fs);
  const wanted = edits(objectOfText(located.text, located.path));
  if (wanted.length === 0) return null;
  const next = spliceJson(located.text, wanted);
  const refusal = await verdictOf({ file: "project.json", text: next, path: located.path, hostPath: options.hostPath });
  if (refusal !== null) throw new SettingsEditRefusal(refusal);
  return replaceWhole(fs, located.path, next);
}

/**
 * Replace a file whole: copy the current file to its backup, then write the new text beside it and rename it over the file. The backup goes through a temporary name, so `.bak` is never half a copy, and the new text is flushed and renamed over the file in one step, so a failure at any step leaves the old file as it was.
 * @param fs the file operations to write with
 * @param path the file to replace
 * @param text the new text of the file
 */
function replaceWhole(fs: FileSystem, path: string, text: string): string {
  const mode = fs.mode(path);
  const backup = `${path}.bak`;
  backUp(fs, path, mode);
  writeReplacement({ fs, path, text, mode });
  return backup;
}

type Replacement = Readonly<{ fs: FileSystem; path: string; text: string; mode: number }>;

function backUp(fs: FileSystem, path: string, mode: number): void {
  try {
    stageBackup(fs, path, mode);
  } catch (error) {
    fs.remove(`${path}.bak.next`);
    throw error;
  }
}

function stageBackup(fs: FileSystem, path: string, mode: number): void {
  fs.copyFile(path, `${path}.bak.next`);
  fs.chmod(`${path}.bak.next`, mode);
  fs.rename(`${path}.bak.next`, `${path}.bak`);
}

function writeReplacement(replacement: Replacement): void {
  const { fs, path, text, mode } = replacement;
  const temporary = `${path}.next`;
  try {
    writeFlushed({ fs, path: temporary, text, mode });
    fs.rename(temporary, path);
  } catch (error) {
    fs.remove(temporary);
    throw error;
  }
}

function writeFlushed(replacement: Replacement): void {
  const { fs, path, text, mode } = replacement;
  fs.writeFile(path, text, mode);
  fs.fsync(path);
}

/**
 * Restore the backup: the backup's text must pass the readers, and the file and its backup swap, so a restore can itself be undone. A key this page does not describe is said to need the board restarted, since the page cannot say when it is read.
 * @param options the file locations and the file operations
 * @param file the file to restore
 */
export async function restoreBackup(options: EditOptions, file: EditFile): Promise<Readonly<{ file: EditFile; changes: readonly ChangeShown[] }>> {
  const fs = options.fs ?? NODE_FS;
  const current = await locate(options, file, fs);
  const text = await checkedBackup({ options, file, fs, current });
  const before = objectOfText(current.text, current.path);
  const after = objectOfText(text, `${current.path}.bak`);
  const changes = restoredChanges({ file, before, after, fs });
  replaceWhole(fs, current.path, text);
  return { file, changes };
}

async function checkedBackup(request: Readonly<{ options: EditOptions; file: EditFile; fs: FileSystem; current: Located }>): Promise<string> {
  const { options, file, fs, current } = request;
  const backup = `${current.path}.bak`;
  if (!fs.exists(backup)) throw new SettingsEditRefusal(`there is no backup of ${file} to restore`);
  const text = fs.readFile(backup);
  const refusal = await verdictOf({ file, text, path: current.path, hostPath: options.hostPath });
  if (refusal !== null) throw new SettingsEditRefusal(`the backup is refused by the readers, so it is not restored: ${refusal}`);
  return text;
}

type RestoreDiff = Readonly<{ file: EditFile; before: Json; after: Json; fs: FileSystem }>;

function restoredChanges(diff: RestoreDiff): ChangeShown[] {
  return changedPaths(diff.before, diff.after).map((path) => changeOfRestore(diff, path));
}

function changeOfRestore({ file, before, after, fs }: RestoreDiff, path: string[]): ChangeShown {
  const key = path.join(".");
  const described = describedEntry(file, key);
  const editable = described?.edit.editable === true ? described.edit : undefined;
  const applies: Applies = editable?.applies ?? "board";
  const was = valueAt(before, path);
  const value = valueAt(after, path);
  return { key, old: described === undefined ? (JSON.stringify(was) ?? "not set") : wordsOf(described, was, fs),
    new: described === undefined ? (JSON.stringify(value) ?? "not set") : wordsOf(described, value, fs), applies,
    inForce: editable === undefined ? "in force after the board restarts: ticket:serve and ticket:ui, since this page does not change the key." : inForceOf(editable, applies),
    changed: true, dangerous: null };
}

/**
 * The paths that differ between two parsed files: a list or a value is one key, an object's keys are read one by one. A path is kept as its segments, since a key may hold a dot.
 * @param before the parsed file as it is now
 * @param after the parsed file as it would be
 * @param at the path of the values being compared, from the top of the file
 */
function changedPaths(before: unknown, after: unknown, at: string[] = []): string[][] {
  if (isObject(before) && isObject(after)) {
    const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])];
    return keys.flatMap((key) => changedPaths(before[key], after[key], [...at, key]));
  }
  return isDeepStrictEqual(before, after) ? [] : [at];
}

/**
 * The schema entry that describes `key` in `file`, the more exact of two that match, or undefined when none does: what `restoreBackup` and `atomaut mcp`'s `config` read a key's `applies` and `secret` from.
 * @param file the file the key is in
 * @param key the dotted key
 */
export function describedEntry(file: EditFile, key: string): SchemaEntry | undefined {
  return defaultSchema().filter((entry) => entry.file === file && patternOf(entry.key).pattern.test(key)).sort((a, b) => patternOf(b.key).literal - patternOf(a.key).literal)[0];
}
