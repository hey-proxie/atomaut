// @ts-check
/**
 * Where two sets of paths meet, and how: the same file, a file within a directory, a shared path.
 */
import type { Overlap, Pair } from "../overlap-hold.types.ts";
import { repositoryPath } from "./counted-paths.ts";

/** The repository-prefixed paths both `mine` and `theirs` name, each narrow path once, in `mine`'s order: the file where one is a file and the other a directory that holds it. PURE. */
export const sharedPaths = (mine: readonly string[], theirs: readonly string[]): string[] =>
  [...new Set(mine.flatMap((own) => theirs.filter((held) => doesPathsOverlap(own, held)).map((held) => (own.length >= held.length ? own : held))))];

/**
 * Whether two repository-prefixed paths touch the same files: they are in one repository, and are equal, or one is a directory (its path ends in
 * `/`) that holds the other. Sibling directories, and a file and a directory it is not in, do not overlap. PURE.
 * @param first a repository-prefixed path
 * @param second the other repository-prefixed path
 */
export function doesPathsOverlap(first: string, second: string): boolean {
  const [repositoryA, pathA] = repositoryPath(first);
  const [repositoryB, pathB] = repositoryPath(second);
  if (repositoryA !== repositoryB) return false;
  return pathA === pathB || (pathA.endsWith("/") && pathB.startsWith(pathA)) || (pathB.endsWith("/") && pathA.startsWith(pathB));
}

/**
 * Every overlap between the claims `mine` and `held`, each narrow path once, in `mine`'s order. PURE.
 * @param mine the waiting run's paths
 * @param held the holder's paths
 * @param pair the keys of the waiting run and of the holder
 */
export function overlapsBetween(mine: readonly string[], held: readonly string[], pair: Pair): Overlap[] {
  const found = new Map<string, Overlap>();
  const overlaps = mine.flatMap((own) => overlapsOf(own, held, pair));
  for (const overlap of overlaps) {
    if (!found.has(overlap.path)) found.set(overlap.path, overlap);
  }
  return found.values().toArray();
}

/**
 * The overlaps of one path of the queued run with each held path it shares a path with.
 *
 * @param own the queued run's path
 * @param held the held paths
 * @param pair the keys of the waiting run and the holder
 */
function overlapsOf(own: string, held: readonly string[], pair: Pair): Overlap[] {
  return held.filter((claim) => doesPathsOverlap(own, claim)).map((theirs) => overlapOf(own, theirs, pair));
}

/**
 * How the claim `own` of the waiting run and the claim `theirs` of the holder overlap: the narrower path, and the run whose directory claim is the wider (null when both name the same path). PURE.
 * @param own the waiting run's claim
 * @param theirs the holder's claim
 * @param pair the keys of the waiting run and of the holder
 * @param pair.waiting the key of the waiting run
 * @param pair.holder the key of the holder
 */
function overlapOf(own: string, theirs: string, { waiting, holder }: Pair): Overlap {
  const [, ownPath] = repositoryPath(own);
  const [, theirPath] = repositoryPath(theirs);
  if (ownPath === theirPath) return { path: ownPath, folderOf: null, folder: null };
  const ownIsWider = ownPath.endsWith("/") && theirPath.startsWith(ownPath);
  return ownIsWider ? { path: theirPath, folderOf: waiting, folder: ownPath } : { path: ownPath, folderOf: holder, folder: theirPath };
}
