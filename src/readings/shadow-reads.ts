// @ts-check
/**
 * With the marker absent a tap writes nothing and makes no directory, so merging this starts nothing. Nothing in this file creates the marker: the host arrangement that opens the window does.
 */
import { existsSync, mkdirSync, readdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { stateEntryPath } from "../host/host-config.ts";
import type { EncodedValue, PruneResult, PruneShadowReadsOptions, RecordOpenTickInput, ReportTapFailureInput, ShadowListing, TapResult, TapShadowReadsOptions, UnrecordedTap, Walk, WrittenRecord, WriteRecordInput } from "./shadow-reads.types.ts";

/** The marker whose EXISTENCE opens the window. Not read for content. */
export const SHADOW_WINDOW_MARKER = "shadow-window-open";
/** Where the records go, under the state directory. */
export const SHADOW_READS_DIR = "shadow-reads";
/**
 * One hour of ticks at two minutes. The runner records a GAP for a tick id it never saw, so pruning loses no information it needs.
 * Without pruning a window would keep 1,440 records, two days of ticks, which is the failure this bound prevents.
 */
export const KEEP_TICKS = 30;

const RECORD_NAME = /^(\d+)\.json$/;
/**
 * A temp name never matches `RECORD_NAME`, so the runner listing the directory cannot mistake one for a tick.
 * @param tick the tick id the record is for
 */
const temporaryName = (tick: number) => `.${tick}.json.tmp`;
const TEMP_NAME = /^\.\d+\.json\.tmp$/;

/** The key that marks a tagged object, and the tags this module writes and reads. Nothing else carries one. */
const TYPE_TAG = "$type";
const KNOWN_TAGS = new Set(["Map", "Set", "Date"]);
/** A tick that holds a thousand class instances must not write a thousand log lines every two minutes. */
const MAX_DIAGNOSTICS = 10;

const isPlainObject = (value: unknown) => {
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};

/**
 * Encode the children of one object. `path` names where each sits IN THE FILE AS WRITTEN (`.entries[0][1]`), so a diagnostic can be followed there.
 * @param value the object being encoded
 * @param path where the object sits in the file as written
 * @param walk the encoding state, with the diagnostics so far
 */
function encodeObject(value: object, path: string, walk: Walk): unknown {
  if (value instanceof Date) return { [TYPE_TAG]: "Date", iso: Number.isNaN(value.getTime()) ? null : value.toISOString() };
  const child = (item: unknown, at: string) => encodeShadowAt(item, `${path}${at}`, walk);
  if (value instanceof Map) return { [TYPE_TAG]: "Map", entries: [...value].map(([k, v], i) => [child(k, `.entries[${i}][0]`), child(v, `.entries[${i}][1]`)]) };
  if (value instanceof Set) return { [TYPE_TAG]: "Set", values: [...value].map((item, i) => child(item, `.values[${i}]`)) };
  if (Array.isArray(value)) return value.map((item, i) => child(item, `[${i}]`));
  if (!isPlainObject(value)) note(path, `is a ${value.constructor?.name ?? "non-plain object"}, which is not a Map, a Set or a Date; it was written as a plain object and will not revive as one`, walk);
  else if (KNOWN_TAGS.has((value as any)[TYPE_TAG])) note(path, `holds ${TYPE_TAG} "${(value as any)[TYPE_TAG]}", which reading would turn into a ${(value as any)[TYPE_TAG]}`, walk);
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, child(item, `.${key}`)]));
}

/**
 * @param path where the value sits in the file
 * @param what what is wrong with it, a sentence that follows the path
 * @param walk the diagnostics to add to
 */
function note(path: string, what: string, walk: Walk) {
  if (walk.diagnostics.length < MAX_DIAGNOSTICS) walk.diagnostics.push(`${path} ${what}`);
  else if (walk.diagnostics.length === MAX_DIAGNOSTICS) walk.diagnostics.push("and more values the tap cannot encode, not listed");
}

/** @param value @returns {value is Record<string, unknown>} */
const isTagged = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value) && isPlainObject(value);

/**
 * Read one record's text back, with its Map, Set and Date restored. This is what the shadow runner calls, instead of keeping a copy of the reviver. It lives beside the writer so the two cannot drift.
 * The result is `any`: a record is `{ tick, args, orders }`, but the text is whatever JSON was handed in.
 * @param text the record's JSON text, as read from the file
 */
export const parseShadowRecord = (text: string): any => JSON.parse(text, reviveShadowValue);

/**
 * The `JSON.parse` reviver that undoes `encodeShadowValue`. `JSON.parse` calls it children first, so a tagged object arrives with its contents already revived.
 * An object it does not recognise -- no tag, another tag, or a known tag with the wrong shape -- is returned AS IT WAS, so a record written before #2858 still reads.
 * @param _key the property name JSON.parse passes, not used here
 * @param value the parsed value to revive
 */
export function reviveShadowValue(_key: string, value: unknown) {
  if (!isTagged(value)) return value;
  const isPair = (entry: unknown): boolean => Array.isArray(entry) && entry.length === 2;
  if (value[TYPE_TAG] === "Map" && Array.isArray(value.entries) && value.entries.every(isPair)) return new Map(value.entries);
  if (value[TYPE_TAG] === "Set" && Array.isArray(value.values)) return new Set(value.values);
  if (value[TYPE_TAG] === "Date") {
    const iso = value.iso;
    if (typeof iso === "string" || iso === null) return new Date(iso ?? NaN);
  }
  return value;
}

const causeText = (cause: unknown) => (Error.isError(cause) ? cause.message : String(cause));

/**
 * Record one tick's `decide` call, if the shadow window is open. `args` is the exact object `decide` was called with and `orders`
 * its RAW return (before `withStalePrimaryNotice`), so the runner compares like with like.
 *
 * NEVER THROWS, and never changes what the tick does: a failure is written to `log` with its cause and returned in `diagnostic`.
 * That includes a failed PRUNE after a good write: `recorded` is then true, and `diagnostic` carries the pruning failures.
 * The record is on disk by then, so an unencodable value or a failed prune is reported and does not make the tap fail.
 * The shadow adds no GitHub calls, so the live gate taps its own `decide` call: a second read by the runner would see changes made between the two reads, and that difference would be the clock, not the code.
 * @param options what the tick passed to `decide`, and where its record goes
 * @param options.args the exact object `decide` was called with
 * @param options.orders `decide`'s raw return, before `withStalePrimaryNotice`
 * @param options.tick the tick's id, by default the time in ms
 * @param options.stateDir the state directory that holds the marker and the records
 * @param options.keep how many records to keep
 * @param options.log receives each line of diagnosis, to stderr by default
 */
export function tapShadowReads({ args, orders, tick = Date.now(), stateDir: stateDirectory = stateEntryPath(""), keep = KEEP_TICKS, log = (line) => process.stderr.write(line) }: TapShadowReadsOptions): TapResult {
  try {
    if (!existsSync(join(stateDirectory, SHADOW_WINDOW_MARKER))) return { recorded: false };
    return recordOpenTick({ directory: join(stateDirectory, SHADOW_READS_DIR), tick, args, orders, keep, log });
  } catch (error) {
    return reportTapFailure({ tick, stateDirectory, cause: error, log });
  }
}

function recordOpenTick({ directory, tick, args, orders, keep, log }: RecordOpenTickInput): TapResult {
  const written = writeRecord({ directory, tick, args, orders });
  const { path } = written;
  const diagnostics = [...written.diagnostics, ...pruneShadowReads(directory, { keep }).diagnostics];
  for (const line of diagnostics) log(`shadow-reads: ${line}\n`);
  return diagnostics.length === 0 ? { recorded: true, path } : { recorded: true, path, diagnostic: diagnostics.join("; ") };
}

function reportTapFailure({ tick, stateDirectory, cause, log }: ReportTapFailureInput): UnrecordedTap {
  const diagnostic = `could not record tick ${tick} under ${join(stateDirectory, SHADOW_READS_DIR)}: ${causeText(cause)}`;
  log(`shadow-reads: ${diagnostic}\n`);
  return { recorded: false, diagnostic };
}

/**
 * Keep the newest `keep` records and delete the rest, OLDEST first by tick id; also sweep temp debris an interrupted write left.
 * Never throws: a file that will not go is named in `diagnostics` and the others are still tried.
 * @param directory the directory the records are in
 * @param options what to keep
 * @param options.keep how many of the newest records stay
 */
export function pruneShadowReads(directory: string, { keep = KEEP_TICKS }: PruneShadowReadsOptions = {}): PruneResult {
  const listing = listShadowDirectory(directory);
  if ("failure" in listing) return { removed: [], diagnostics: [listing.failure] };
  return removeShadowFiles(directory, staleShadowNames(listing.names, keep));
}

function listShadowDirectory(directory: string): ShadowListing {
  try {
    return { names: readdirSync(directory) };
  } catch (error) {
    return { failure: `could not list ${directory}: ${causeText(error)}` };
  }
}

function staleShadowNames(names: string[], keep: number): string[] {
  const ticks = names.filter((name) => RECORD_NAME.test(name)).toSorted((a, b) => Number(a.match(RECORD_NAME)?.[1]) - Number(b.match(RECORD_NAME)?.[1]));
  return [...ticks.slice(0, Math.max(0, ticks.length - keep)), ...names.filter((name) => TEMP_NAME.test(name))];
}

function removeShadowFiles(directory: string, names: string[]): PruneResult {
  const removed: string[] = [];
  const diagnostics: string[] = [];
  for (const name of names) {
    const failure = removeShadowFile(join(directory, name));
    if (failure === null) removed.push(name);
    else diagnostics.push(failure);
  }
  return { removed, diagnostics };
}

function removeShadowFile(path: string): string | null {
  try {
    unlinkSync(path);
    return null;
  } catch (error) {
    return `could not remove ${path}: ${causeText(error)}`;
  }
}

/**
 * Write one tick's record atomically, and return its path with whatever `args` held that the tap could not encode.
 * It writes a temp name in the same directory and renames it over the record, so the runner never reads half a file.
 * @param options the directory, tick, value and orders to write
 * @param options.directory the directory the records are in
 * @param options.tick the tick id, which names the record
 * @param options.args the object to write, encoded first
 * @param options.orders the orders to store with it
 */
function writeRecord({ directory, tick, args, orders }: WriteRecordInput): WrittenRecord {
  mkdirSync(directory, { recursive: true });
  const { encoded, diagnostics } = encodeShadowValue(args);
  const temporary = join(directory, temporaryName(tick));
  const final = join(directory, `${tick}.json`);
  writeFileSync(temporary, JSON.stringify({ tick, args: encoded, orders }));
  renameSync(temporary, final);
  return { path: final, diagnostics };
}

/**
 * Turn `value` into something `JSON.stringify` writes faithfully: a Map, a Set and a Date as tagged objects (recursively, so a Map inside a Map or an array
 * survives), everything plain as it was. Anything else non-plain comes back in `diagnostics`, naming its key path and its constructor, and does not throw;
 * only a CYCLE throws, which `tapShadowReads` turns into its own diagnostic.
 * A bare `JSON.stringify` writes a Map as `{}`, which is why the three types are tagged.
 * Any other non-plain value is named by its path, so a new type in `decide`'s arguments fails on the first tick.
 * @param value the value to encode
 * @param root the name the value is given in diagnostics
 */
export function encodeShadowValue(value: unknown, root: string = "args"): EncodedValue {
  const walk: Walk = { diagnostics: [], ancestors: [] };
  return { encoded: encodeShadowAt(value, root, walk), diagnostics: walk.diagnostics };
}

/**
 * @param value the value at this point in the file
 * @param path where the value sits in the file
 * @param walk the encoding state, with the diagnostics so far
 */
function encodeShadowAt(value: unknown, path: string, walk: Walk) {
  if (typeof value === "bigint" || typeof value === "function" || typeof value === "symbol") return leaveOut(path, value, walk);
  if (value === null || typeof value !== "object") return value;
  enterAncestor(value, path, walk);
  return encodeEnteredObject(value, path, walk);
}

function enterAncestor(value: object, path: string, walk: Walk) {
  if (walk.ancestors.includes(value)) throw new TypeError(`circular structure at ${path}`);
  walk.ancestors.push(value);
}

function encodeEnteredObject(value: object, path: string, walk: Walk) {
  try {
    return encodeObject(value, path, walk);
  } finally {
    walk.ancestors.pop();
  }
}

/**
 * A `bigint`, a function or a symbol cannot be written as JSON at all (`JSON.stringify` throws on the first and silently drops the others).
 * It is named and left out, so the file is still written and the gap is on the log.
 * @param path where the value sits in the file
 * @param value the bigint, function or symbol that is left out
 * @param walk the diagnostics to add to
 */
function leaveOut(path: string, value: unknown, walk: Walk) {
  note(path, `is a ${typeof value}, which cannot be written as JSON; it was left out of the record`, walk);
  return undefined;
}
