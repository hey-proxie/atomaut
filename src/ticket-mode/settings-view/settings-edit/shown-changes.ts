// @ts-check
/** What a change shows the page: the key, what it was and becomes in words, and when it is in force. A secret path is shown with whether its file exists, never what it holds. */
import { isDeepStrictEqual } from "node:util";

import { inForceOf } from "../../config-schema/config-schema.ts";
import type { Applies, SchemaEntry } from "../../config-schema/config-schema.types.ts";
import type { Edit as JsonEdit } from "../json-edit.types.ts";
import { isObject,valueAt } from "../json-value.ts";
import type { Change, ChangeShown, EditOptions,FileSystem, PlanRequest } from "../settings-edit.types.ts";
import type { Json } from "../settings-verdict.types.ts";
import { objectOfText } from "./file-reading.ts";
import { describedEntry,resolve } from "./key-entry.ts";
import type { RestoreDiff } from "./shown-changes.types.ts";

/**
 * What must restart for a change to a key of the exposure block that `atomaut plugin` makes (A11-162): the instance, the page and the terminal each read where the board is served, and the
 * terminal service is started on loopback or given its entry by the same command that starts the others. The Settings page keeps each entry's own words, which the plugin declares.
 */
const EXPOSURE_KEY = /^tickets\.providers\.exposure(?:\.|$)/;
const EXPOSURE_IN_FORCE = "in force after the instance, the page and the terminal restart: run `atomaut start instance`, `atomaut start ui` and `atomaut start terminal`.";

export function resolvedChange(request: PlanRequest, current: Json, change: Change) {
  const { options, file, fs } = request;
  const { entry, path } = resolve(options, file, change.key);
  const applies: Applies = entry.key === "tickets.max" && doesQueueOwnMax(options, fs) ? "none" : entry.edit.applies;
  const edit: JsonEdit = "remove" in change ? { path, remove: true } : { path, value: change.value };
  const was = valueAt(current, path);
  const isChanged = "remove" in change ? was !== undefined : !isDeepStrictEqual(was, change.value);
  const shown: ChangeShown = { key: change.key, old: wordsOf(entry, was, fs), new: "remove" in change ? removedWords(entry) : wordsOf(entry, change.value, fs),
    changed: isChanged, applies, inForce: options.plugins === true && EXPOSURE_KEY.test(change.key) ? EXPOSURE_IN_FORCE : inForceOf(entry.edit, applies), dangerous: entry.edit.dangerous ?? null };
  return { change, edit, shown };
}

/**
 * A value as the page shows it, in words: a secret path with whether its file exists, never what the file holds.
 * @param entry the schema entry the value belongs to
 * @param value the value to show
 * @param fs the file operations, for whether a secret's file exists
 */
function wordsOf(entry: SchemaEntry, value: unknown, fs: FileSystem): string {
  if (value === undefined) return "not set";
  if (typeof value === "string" && entry.secret === "path") return `${value} (the file ${fs.exists(value) ? "exists" : "is missing"})`;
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
function doesQueueOwnMax(options: EditOptions, fs: FileSystem): boolean {
  if (options.queuePath === undefined || !fs.exists(options.queuePath)) return false;
  return doesQueueFileSetMax(fs, options.queuePath);
}

function doesQueueFileSetMax(fs: FileSystem, queuePath: string): boolean {
  try {
    return typeof objectOfText(fs.readFile(queuePath), "the queue").max === "number";
  } catch {
    return false;
  }
}

export function restoredChanges(diff: RestoreDiff): ChangeShown[] {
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
