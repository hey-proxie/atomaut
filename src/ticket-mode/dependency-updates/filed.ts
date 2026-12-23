// @ts-check
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/**
 * Why the board could not queue what an earlier run of this request made, in one line (`refusal`), and whether the writer has been asked again with it (`reasked`). Both are absent on an entry no refusal touched, and on
 * an entry an older release wrote.
 */
export type Refused = Readonly<{ refusal?: string; reasked?: boolean }>;
/**
 * What a re-ask of `entry` carries: the refusal recorded on it, and that the writer is asked again with it; nothing for an entry no refusal touched. PURE.
 * @param entry the entry that is asked again, or undefined when there is none
 */
export const reaskOf = (entry: Refused | undefined): Refused => (entry?.refusal === undefined ? {} : { refusal: entry.refusal, reasked: true });

/** A request the writer has not finished. `attempts` counts the runs that ended making no ticket before this one. A re-ask carries the refusal it was asked with. */
export type Requested = Readonly<{ state: "requested"; writerRun: string; at: number; attempts: number }> & Refused;
/** A request that made a ticket: its key, whether the board is to queue it (a run that made exactly one, ending well), and whether it has; a ticket it could not queue carries the refusal. */
export type Filed = Readonly<{ state: "filed"; ticket: string; queue: boolean; queued: boolean }> & Refused;
/**
 * A request whose run ended making no ticket, why, when, how many runs have, and the tool's release that recorded it (absent on an entry an older release wrote, and when the release could not be read). A re-ask that made none
 * keeps the refusal it was asked with. The sweep removes it once its pull request is no longer open, so no one edits the file by hand.
 */
export type Failed = Readonly<{ state: "failed"; attempts: number; at: number; reason: string; release?: string }> & Refused;
export type Entry = Requested | Filed | Failed;

/**
 * The state on disk. A key in `tickets` (`majorKey`, `redGroupKey`) is never requested again, except a `failed` one, which is asked again after a wait (`due`), and a `filed` one the board could not queue, which is asked again once, at once, with the refusal's words. `reruns` maps a pull request to the head whose failed checks were rerun once, so a red head is rerun once and the second red files.
 */
export type DependencyState = { tickets: Record<string, Entry>; reruns: Record<string, string> };

export const emptyState = (): DependencyState => ({ tickets: {}, reruns: {} });

/**
 * The state on disk, or an empty one when there is no file. A file that cannot be read THROWS, whatever part of it is wrong: reading it as empty would ask for every ticket, or rerun every head, again.
 * @param path the file the state is read from
 */
export function loadState(path: string): DependencyState {
  if (!existsSync(path)) return emptyState();
  const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (!isStateRecord(parsed)) throw new Error(`${path} is not a dependency ticket record`);
  return parsed;
}

const STATES: readonly unknown[] = ["requested", "filed", "failed"];

/**
 * Whether `value` is a plain object, not a list and not null.
 * @param value the value to check
 */
const isPlainObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Whether `value` is absent or of the `type` named.
 * @param value the value to check
 * @param type the type the value may have, besides being absent
 */
const isOptional = (value: unknown, type: "string" | "boolean"): boolean => value === undefined || typeof value === type;

/**
 * Whether `entry` is an entry {@link saveState} writes: a known state, and a refusal (text), a re-ask (true or false) and a release (text) only when present.
 * @param entry the value to check
 */
const isEntry = (entry: unknown): boolean =>
  isPlainObject(entry) && STATES.includes(entry.state) && isOptional(entry.refusal, "string") && isOptional(entry.reasked, "boolean") && isOptional(entry.release, "string");

/**
 * Whether `value` is what {@link saveState} writes: `tickets` maps keys to entries of a known state, and `reruns` maps keys to the head (text) rerun. Both maps are required: a part that is missing or malformed is not empty.
 * @param value the value to check
 */
function isStateRecord(value: unknown): value is DependencyState {
  if (!isPlainObject(value) || !isPlainObject(value.tickets) || !isPlainObject(value.reruns)) return false;
  return Object.values(value.tickets).every(isEntry) && Object.values(value.reruns).every((head) => typeof head === "string");
}

/**
 * Replace the file whole: write beside it, then rename over it.
 * @param path the file to replace
 * @param state the state written to the file
 */
export function saveState(path: string, state: DependencyState): void {
  mkdirSync(dirname(path), { recursive: true });
  const next = `${path}.next`;
  writeFileSync(next, `${JSON.stringify(state, null, 2)}\n`);
  renameSync(next, path);
}
