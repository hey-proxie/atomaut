/**
 * The sets of paperwork gaps each pull request's worker was given (HEY-415), by head: a waiting run is told each set once, however often the hold is lifted and comes back.
 * Kept in `tickets/paperwork-told.json` under the state directory, so a restart tells nothing again.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** One set of gaps of one pull request's head, by its digest. */
export type ToldSet = Readonly<{ url: string; head: string; digest: string }>;

/** For each pull request, the head last given gaps, and the digests of the sets given at it. */
export type Told = Readonly<Record<string, Readonly<{ head: string; sets: readonly string[] }>>>;

/** Where the record is, in the board's state at `stateDir`. */
export const toldPath = (stateDir: string): string => join(stateDir, "tickets", "paperwork-told.json");

/** What names a set of `misses`, whatever their order. PURE. */
export const setDigest = (misses: readonly string[]): string => createHash("sha256").update(JSON.stringify(misses.toSorted())).digest("hex");

/**
 * Whether `told` holds `set`. PURE.
 * @param told the record
 * @param set the set asked about
 */
export const wasToldSet = (told: Told, set: ToldSet): boolean => setsAt(told, set).includes(set.digest);

/** Adds `sets` to the record under `stateDir`; a new head replaces what the pull request had. THROWS when the record cannot be read or written. */
export function recordTold(stateDir: string, sets: readonly ToldSet[]): void {
  writeTold(stateDir, sets.reduce(withSet, readTold(stateDir)));
}

/** Takes `sets` back out of the record under `stateDir`. THROWS when the record cannot be read or written. */
export function takeBackTold(stateDir: string, sets: readonly ToldSet[]): void {
  writeTold(stateDir, sets.reduce(withoutSet, readTold(stateDir)));
}

function withSet(told: Told, set: ToldSet): Told {
  const { url, head, digest } = set;
  return { ...told, [url]: { head, sets: [...new Set([...setsAt(told, set), digest])] } };
}

function withoutSet(told: Told, set: ToldSet): Told {
  const { url, head, digest } = set;
  return { ...told, [url]: { head, sets: setsAt(told, set).filter((each) => each !== digest) } };
}

const setsAt = (told: Told, { url, head }: ToldSet): readonly string[] => (told[url]?.head === head ? told[url].sets : []);

/** The record under `stateDir`: empty when there is none yet. THROWS when it is there and cannot be read, so nothing is written over it. */
export function readTold(stateDir: string): Told {
  try {
    return toldOf(JSON.parse(readFileSync(toldPath(stateDir), "utf8")));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw error;
  }
}

/** `value` as the record it is to be. THROWS when it is none. PURE. */
function toldOf(value: unknown): Told {
  const isRecord = typeof value === "object" && value !== null && Object.values(value).every((each) => Array.isArray((each as { sets?: unknown } | null)?.sets));
  if (!isRecord) throw new Error("it is not a record of the sets told");
  return value as Told;
}

/**
 * Writes `told` whole, through a temporary file renamed over the last one.
 * @param stateDir the board's state directory
 * @param told the record
 */
function writeTold(stateDir: string, told: Told): void {
  const path = toldPath(stateDir);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.tmp`, JSON.stringify(told, null, 1));
  renameSync(`${path}.tmp`, path);
}
