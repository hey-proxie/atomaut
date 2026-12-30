// @ts-check
/**
 * Which repository-prefixed paths count for overlap: files a run's work writes, not the scaffolding of a ticket's own file.
 */
import { SCAFFOLD_DIRS } from "../../../../host/scaffold-directories.ts";
import type { ViewEntry } from "../../view-types-and-filters.ts";
import { isMergeHarmless } from "../merges-without-harm.ts";
import { throughMoves } from "../moved-paths.ts";
import { isNeverHeld } from "../never-holds.ts";
import { otherTicketFolder } from "../other-ticket-folder.ts";

/**
 * Split a repository-prefixed path, `<repo>:<path>`, into its repository and its path within it. PURE.
 * @param path a repository-prefixed path
 */
export const repositoryPath = (path: string): [string, string] => {
  const cut = path.indexOf(":");
  return [path.slice(0, cut), path.slice(cut + 1)];
};

/**
 * Whether a repository-prefixed `path` counts for overlap for the run `entry`: it names a file, two changes to it do not merge without harm ({@link isMergeHarmless}, HEY-297), and it is not a file its repository declares generated
 * (`entry.generated`, A11-558), which a command rebuilds, or one the board's `tickets.neverHold` names (`entry.neverHold`, HEY-319). PURE.
 */
export const isCountingForOverlap = (entry: Pick<ViewEntry, "generated" | "neverHold">, path: string): boolean =>
  isWrittenByWork(entry, path) && !isMergeHarmless(repositoryPath(path)[1]) && !isNeverHeld(entry.neverHold ?? [], path);

/** `paths`, claimed by the plan of the run `entry`, without those in another ticket's folder ({@link otherTicketFolder}, HEY-319). Only a plan's claim is dropped: what a commit or a pull request really changes there still counts. PURE. */
export const ownPlanPaths = (entry: ViewEntry, paths: readonly string[]): string[] => paths.filter((path) => otherTicketFolder(entry.ticket.key, path) === null);

/** Whether a repository-prefixed `path` is a file the work of the run `entry` writes by hand: it names a file of its work ({@link isNamingWorkFile}) that its repository does not declare generated. PURE. */
export const isWrittenByWork = (entry: Pick<ViewEntry, "generated">, path: string): boolean => isNamingWorkFile(path) && !(entry.generated ?? []).includes(path);

/** Whether a repository-prefixed `path` names a file and not the scaffolding of a ticket's own file (see {@link SCAFFOLD_DIRS}). An empty name is a list cut short, which names no file. PURE. */
export function isNamingWorkFile(path: string): boolean {
  const [, inRepository] = repositoryPath(path);
  return inRepository !== "" && SCAFFOLD_DIRS.every((directory) => !inRepository.startsWith(directory));
}

/**
 * Whether the plan paths `planned` and the changed files `changed` name files and none of them counts for the run `entry` ({@link isCountingForOverlap}, and {@link ownPlanPaths} for the plan's): the files the work changes are known
 * and none is contested, so it claims nothing and not its whole repository (A11-558, HEY-297). PURE.
 */
export const isNamingOnlyUncontested = (entry: ViewEntry, planned: readonly string[], changed: readonly string[]): boolean =>
  [...planned, ...changed].some(isNamingWorkFile) && [...ownPlanPaths(entry, throughMoves(entry, planned)), ...changed].every((path) => !isCountingForOverlap(entry, path));
