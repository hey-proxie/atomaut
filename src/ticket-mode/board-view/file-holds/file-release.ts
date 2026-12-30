// @ts-check
/**
 * WHEN A RUN GIVES UP FILES (HEY-595): while it is idle in a declared wait on outside work, and a pull request of its current step has merged, it holds only the files it still has unmerged. The hold, the card and the wait
 * record all read the rule here. Like the rest of `board-view/`, it is sent to the browser as one script with its relative imports dropped.
 */
import { earlierPullsOf } from "../steps/plan-steps.ts";
import { mergedUrlsOf } from "../steps/plan-steps/after-merge.ts";
import type { ViewEntry } from "../view-types-and-filters.ts";
import type { NamePaths } from "./file-release.types.ts";
import { holderClaimOf, isLive } from "./overlap-hold/claims.ts";
import { repositoryPath } from "./overlap-hold/counted-paths.ts";
import { isHolding } from "./overlap-hold/holding-runs.ts";
import { doesPathsOverlap } from "./overlap-hold/path-overlap.ts";

/** The declared waits on work outside the run's own tree: none of them ends with the worker about to edit more of the same code. */
const OUTSIDE_WAITS: ReadonlySet<string> = new Set(["fleetJob", "fleetLease", "fleetFree", "ciRun", "session"]);

/**
 * Whether the run is idle on a `working` note: the board has seen its worker settle and has not woken it. PURE.
 * @param entry the run
 */
export const isIdleOnNote = (entry: ViewEntry): boolean =>
  entry.phase === "running" && entry.working?.idleSince !== undefined && entry.working.woke === undefined;

/**
 * Whether every event of the run's declared wait is work outside its tree, and it declared one: a shell of its own (`waitingOn`), a pull request, ticket or file wait, or a mix with one of those, is not. PURE.
 * @param entry the run
 */
export const isWaitingOutside = (entry: ViewEntry): boolean => {
  const waits = entry.working?.waits ?? [];
  return isIdleOnNote(entry) && entry.working?.waiting === true && waits.length > 0 && waits.every(({ kind }) => OUTSIDE_WAITS.has(kind));
};

/**
 * Whether a pull request of the run's current step, or pass, has merged: those of earlier steps do not count. PURE.
 * @param entry the run
 */
export const hasMergedStepPull = (entry: ViewEntry): boolean => {
  const earlier = earlierPullsOf(entry);
  return mergedUrlsOf(entry).some((url) => !earlier.has(url));
};

/**
 * Whether the run's record was read for the idle period it is in now: any other stamp counts for nothing. PURE.
 * @param entry the run
 */
export const isReadForThisWait = (entry: ViewEntry): boolean =>
  entry.fileRelease !== undefined && entry.fileRelease.at === entry.working?.at && entry.fileRelease.idleSince === entry.working?.idleSince;

/**
 * Why a run that holds a queued run up still holds the file, the first that applies (HEY-595). PURE.
 * @param holder the run that holds it
 */
export function stillHeldWhy(holder: ViewEntry): string {
  if (!isLive(holder)) return "its pull request is not merged";
  if (!isIdleOnNote(holder)) return "it is at work";
  if (!hasMergedStepPull(holder)) return "it has merged no pull request of this step yet";
  if (!isWaitingOutside(holder)) return "it waits on a ticket, a pull request, a file or its own shell, not on outside work";
  if (!isReadForThisWait(holder)) return "its worktree is not read yet";
  const { why, unmerged } = holder.fileRelease ?? {};
  if (unmerged !== undefined) return "its changes to the file are not merged";
  return why === undefined ? "its worktree is not read yet" : `its worktree could not be read (${why})`;
}

/** The claimed `path` as a card names it: without its repository, and a whole repository by its name. PURE. */
const inWords = (path: string): string => {
  const [repository, within] = repositoryPath(path);
  return within === "" ? `all of ${repository}` : within;
};

/** The key of the first run of `entries` other than `entry` that holds `path`, or null when none does. PURE. */
const holderKeyOf = (entry: ViewEntry, path: string, entries: readonly ViewEntry[]): string | null =>
  entries.find((other) => other.ticket.key !== entry.ticket.key && isHolding(other) && holderClaimOf(other).paths.some((held) => doesPathsOverlap(held, path)))?.ticket.key ?? null;

/**
 * What the card of a run that gave files up says of them, or null when it gave none up and none is out. `named` lists paths as the wait line does. PURE.
 * @param entry the run
 * @param entries the board's runs
 * @param named lists the paths, cut short when there are many
 */
export function gaveUpLine(entry: ViewEntry, entries: readonly ViewEntry[], named: NamePaths): string | null {
  const { released = [], out = [] } = entry.fileRelease ?? {};
  const byHolder = Map.groupBy(released, (path) => holderKeyOf(entry, path, entries));
  const gave = [...byHolder].map(([key, paths]) => `Gave up ${named(paths.map(inWords))} while it waits; ${key === null ? "nobody has it" : `${key} has it`}`);
  const withOthers = out.map(({ path, key, pull }) => `${inWords(path)} is with ${key}${pull === undefined ? "" : ` #${pull}`} until that run lets go`);
  const lines = [...gave, ...withOthers];
  return lines.length === 0 ? null : lines.join("; ");
}
