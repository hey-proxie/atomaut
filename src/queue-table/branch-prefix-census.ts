/**
 * Section 6 of the queue table: the remote's branches that carry no owner prefix at all, and how that census reads.
 */
import type { SectionReading } from "./index.types.ts";
import type { BranchCensusReading, BranchPrefixCount } from "./branch-prefix-census.types.ts";

/**
 * A failed branch census is a line, never an incomplete table: a branch has no owner to page over a red result, so it is never worth failing the exit code.
 * @param census the census of remote branches, or null when it could not be read
 * @returns the section's lines, and whether it is incomplete
 */
export function renderBranchPrefixes(census: BranchCensusReading | null): SectionReading {
  if (!census) return { lines: ["   ? could not census remote branches"], incomplete: false };
  const { total, noPrefix } = branchPrefixCensus(census.branches);
  const lines = noPrefix.length === 0
    ? [`   OK  ${total} of ${census.remoteCount} remote branch(es) checked (symbolic refs `
      + "excluded), every one but `main` carries an owner prefix"]
    : noPrefix.map((name) => `   NO PREFIX  ${name} -- not attributable to any session by name`);
  return { lines, incomplete: false };
}

/**
 * PURE. Which of these branch names carry NO owner prefix at all. It asks presence or absence, never which prefix is the right one. `main` is the one name allowed without a prefix, since it is the trunk and not an unattributed stray.
 * @param branchNames the remote's branch names, short form
 */
export function branchPrefixCensus(branchNames: string[]): BranchPrefixCount {
  const noPrefix = branchNames.filter((name) => name !== "main" && !name.includes("/"));
  return { total: branchNames.length, noPrefix };
}

/**
 * The short names of the remote's branches, read from the `git for-each-ref` listing with symbolic refs dropped.
 * @param localRaw the listing: each line a short name, a tab, and its symbolic ref when it has one
 */
export function branchNamesOf(localRaw: string): string[] {
  return localRaw.split("\n").map((line) => line.trim()).filter(Boolean)
    .map((line) => line.split("\t"))
    .filter(([, symref]) => !symref)
    .map(([name]) => name.replace(/^origin\//, ""));
}
