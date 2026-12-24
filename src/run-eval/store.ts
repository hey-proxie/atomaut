// @ts-check
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { type KeySetting } from "./key.ts";
import { type TicketResult } from "../readings/run-eval.ts";

/** Why a run stopped before its set's end: the token cap was reached with tickets still to start. */
export type Stopped = Readonly<{ ran: number; of: number; tokens: number; cap: number; notStarted: readonly string[] }>;

/** A stored run of a set. */
export type StoredRun = Readonly<{
  v: 1;
  set: string;
  sha: string;
  dirty: boolean;
  key: KeySetting | null;
  model: string;
  effort: string;
  /** When the run finished, in milliseconds since the epoch. */
  at: number;
  stopped: Stopped | null;
  results: readonly TicketResult[];
}>;

/**
 * A set's name as its results folder is named: a set given by path is named by its file, without `.json`. PURE.
 *
 * @param set the set, by name or by path
 */
export const setNameOf = (set: string): string => basename(set).replace(/\.json$/, "");

/** The commit an eval runs from, which names its stored results, and whether its checkout had uncommitted changes, tracked or not. */
export type Revision = Readonly<{ sha: string; dirty: boolean }>;

/**
 * The file name a run is stored under. PURE. A dirty run keeps its own name, because the sha alone does not name the code it measured, so it is never stored over the clean run at that sha.
 *
 * @param revision the commit the eval ran from, and whether its checkout had uncommitted changes
 * @param revision.sha the commit the eval ran from
 * @param revision.dirty whether its checkout had uncommitted changes
 * @param key the config key setting the run set, or null when none was set
 */
export const runFileName = ({ sha, dirty }: Revision, key: KeySetting | null): string => `${sha}${dirty ? "-dirty" : ""}${key === null ? "" : `@${key.name}=${key.on ? "on" : "off"}`}.json`;

/**
 * Where a run of `set` from `revision` with `key` is stored. PURE.
 *
 * @param resultsDir the folder that holds every stored run
 * @param set the set the run was of, by name or by path
 * @param options what the run was of
 * @param options.revision the commit the run came from, and whether its checkout was dirty
 * @param options.key the config key setting the run set, or null
 */
export const runPath = (resultsDir: string, set: string, options: { revision: Revision; key: KeySetting | null }): string => join(resultsDir, setNameOf(set), runFileName(options.revision, options.key));

/**
 * Store `run`, replacing a run stored under the same name. Returns the path written. The file is written whole, then moved into place, so a reader never sees half of it.
 *
 * @param resultsDir the folder that holds every stored run
 * @param run the run to store, with its set, revision and key
 */
export function storeRun(resultsDir: string, run: StoredRun): string {
  const path = runPath(resultsDir, run.set, { revision: run, key: run.key });
  mkdirSync(join(resultsDir, setNameOf(run.set)), { recursive: true });
  writeFileSync(`${path}.partial`, `${JSON.stringify(run, null, 2)}\n`);
  renameSync(`${path}.partial`, path);
  return path;
}

/**
 * The stored run `ref` names in `set`'s results. THROWS naming the ref when it is malformed, or matches no stored run or more than one. It refuses an ambiguous ref rather than guess, so a compare never reads the wrong run.
 *
 * @param resultsDir the folder that holds every stored run
 * @param set the set the run was of, by name or by path
 * @param ref the run as a person typed it: a sha or its start, then the dirty and key suffixes
 */
export function loadRun(resultsDir: string, set: string, ref: string): StoredRun {
  const parsed = parseRef(ref);
  if (parsed === null) throw new Error(`${ref} is not a run: give a sha or its start, then -dirty for a run with uncommitted changes, then @<key>=on or @<key>=off for a run that set a key`);
  const folder = join(resultsDir, setNameOf(set));
  const stored = existsSync(folder) ? readdirSync(folder).filter((file) => file.endsWith(".json")) : [];
  const matches = storedFilesMatching(stored, parsed);
  if (matches.length === 0) throw new Error(`no stored run of ${setNameOf(set)} is ${ref} (stored: ${stored.length === 0 ? "none" : stored.map((file) => file.slice(0, -".json".length)).join(", ")})`);
  if (matches.length > 1) throw new Error(`${ref} names ${matches.length} stored runs of ${setNameOf(set)}: ${matches.join(", ")}; give more of the sha`);
  return JSON.parse(readFileSync(join(folder, matches[0]), "utf8")) as StoredRun;
}

function storedFilesMatching(stored: readonly string[], parsed: NonNullable<ReturnType<typeof parseRef>>): string[] {
  return stored.filter((file) => {
    const name = parseRef(file.slice(0, -".json".length));
    return name !== null && name.sha.startsWith(parsed.sha) && name.dirty === parsed.dirty && name.key === parsed.key;
  });
}

/** A ref or a stored file's name, read: a sha or its start, whether it is a dirty run, and the key setting after `@`, or null. Null when it is not that shape. PURE.
 *
 * @param ref the run as a person typed it, or a stored file's name without `.json`
 */
export function parseRef(ref: string): { sha: string; dirty: boolean; key: string | null } | null {
  const found = /^([0-9a-f]{4,40})(-dirty)?(?:@([A-Za-z0-9_.]+=(?:on|off)))?$/.exec(ref.replace(/^[0-9A-F]+/i, (sha) => sha.toLowerCase()));
  return found === null ? null : { sha: found[1], dirty: found[2] !== undefined, key: found[3] ?? null };
}
