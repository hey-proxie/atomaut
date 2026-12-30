// @ts-check
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { log } from "../../pool/pool-state.ts";
import type { RunEvent } from "../../queue/run-log.types.ts";
import { commitsHeld } from "../../unrouted-waits/running.ts";
import { hasAcceptanceFile } from "./acceptance-file.ts";
import type { InstalledReads, Merge, MergedRunEvent, PackageManifestRepository } from "./installed.types.ts";
export { hasAcceptanceFile } from "./acceptance-file.ts";


/** How long after its merge a change in another repository reads as installed, when no release of it can be read: the repository publishes none, or the read says nothing. */
export const OTHER_REPOSITORY_GRACE_MS = 60 * 60_000;

const PULL = /^https:\/\/[^/\s]+\/([^/\s]+\/[^/\s]+)\/pull\/\d+$/;

/**
 * The merges a ticket's run log records. PURE.
 * @param events the ticket's run-log events, when it has any
 */
export const mergesIn = (events: readonly RunEvent[] = []): Merge[] => events
  .filter((event): event is MergedRunEvent => event.kind === "merged")
  .map((event) => ({ url: event.url, at: event.at, ...(typeof event.commit === "string" && { commit: event.commit }) }));

/**
 * Whether ticket `key`'s change is in a release installed on this host. A verifier run sent at merge would look at the old build.
 * A merge into the tool's own repository counts when the tool folder holds the ticket's acceptance file, or when the running version holds its merge commit: the file is named for the branch, which need not carry the ticket's key.
 * A merge into another repository counts once a release of it holds the merge commit, as `reads.released` says (HEY-469); where that says nothing, once {@link OTHER_REPOSITORY_GRACE_MS} has passed.
 * A ticket whose merges the run log no longer holds reads as installed: the board cannot say the change is not there, and a check that waits for ever helps no one.
 * @param reads what the check reads: the tool folder, the clock, the merges, the commits held and what the releases hold
 * @param key the ticket's key
 */
export function isInstalled(reads: InstalledReads, key: string): boolean {
  const merges = reads.merges(key);
  if (merges.length === 0) return true;
  const { toolRoot } = reads;
  const own = toolRoot === undefined ? null : ownRepositoryOf(toolRoot);
  return merges.every((merge) => {
    if (toolRoot !== undefined && isOwn(merge, own)) return hasAcceptanceFile(toolRoot, key) || (merge.commit !== undefined && reads.held.has(merge.commit));
    return reads.released?.(merge) ?? isPastGrace(merge, reads.now());
  });
}

const isOwn = ({ url }: Merge, own: string | null): boolean => own !== null && PULL.exec(url)?.[1] === own;

/** The repository (`owner/name`) of the merge at `url` when it is one other than the tool's own (`own`, null when unknown), or null for a merge into the tool's and an address that is no pull request. PURE. */
export const otherRepositoryOf = ({ url }: Merge, own: string | null): string | null => {
  const repository = PULL.exec(url)?.[1];
  return repository === undefined || repository === own ? null : repository;
};

/** Whether {@link OTHER_REPOSITORY_GRACE_MS} has passed at `now` since the merge at `at`. PURE. */
export const isPastGrace = ({ at }: Merge, now: number): boolean => now - at >= OTHER_REPOSITORY_GRACE_MS;

/** The reasons a history could not be read that the log has said, so each is said once. */
const historySaid = new Set<string>();

/**
 * The {@link InstalledReads.held} of one sweep over the tickets `keys`: git is asked before anything is decided, so it never holds the board's loop, and only about the merges no acceptance file answers for.
 * A history that cannot be read holds nothing, so the file's answer stands, and the log says why once.
 * @param reads the reads of the sweep
 * @param reads.toolRoot the tool folder this instance runs from, when it has one
 * @param reads.merges the merges of a ticket
 * @param keys the tickets the sweep will ask about
 * @param awaited the merges a check waits to see released (HEY-469), asked about whatever acceptance file there is
 */
export async function heldBySweep({ toolRoot, merges }: Pick<InstalledReads, "toolRoot" | "merges">, keys: Iterable<string>, awaited: readonly Merge[] = []): Promise<ReadonlySet<string>> {
  if (toolRoot === undefined) return new Set();
  const own = ownRepositoryOf(toolRoot);
  const awaitedCommits = awaited.flatMap((merge) => (isOwn(merge, own) && merge.commit !== undefined ? [merge.commit] : []));
  const commits = [...new Set([...unnamedCommits(toolRoot, merges, keys), ...awaitedCommits])];
  if (commits.length === 0) return new Set();
  const read = await commitsHeld(commits, { toolRoot });
  if ("held" in read) return read.held;
  sayHistoryOnce(read.unknown);
  return new Set();
}

/**
 * The merge commits in the tool's repository of each ticket of `keys` that no acceptance file of `toolRoot` names.
 * @param toolRoot the tool folder this instance runs from
 * @param merges the merges of a ticket
 * @param keys the tickets to read
 */
function unnamedCommits(toolRoot: string, merges: InstalledReads["merges"], keys: Iterable<string>): string[] {
  const own = ownRepositoryOf(toolRoot);
  const commitsOf = (key: string): string[] => merges(key).flatMap((merge) => (isOwn(merge, own) && merge.commit !== undefined ? [merge.commit] : []));
  const unnamedOf = (key: string): string[] => {
    const commits = commitsOf(key);
    return commits.length === 0 || hasAcceptanceFile(toolRoot, key) ? [] : commits;
  };
  return [...new Set([...keys].flatMap(unnamedOf))];
}

/**
 * Log why the running version's history could not be read, unless the log has said this reason.
 * @param why the reason git gave no answer
 */
function sayHistoryOnce(why: string): void {
  if (!historySaid.has(why)) log(`the running version's history could not be read, so a change no acceptance file names waits for a release: ${why}`);
  historySaid.add(why);
}

/**
 * The repository (`owner/name`) a `package.json` names as its `repository`, or null when it names none. Bad JSON throws: the caller reads it as none.
 * @param manifest the text of the `package.json`
 */
const repositoryNameIn = (manifest: string): string | null => {
  const { repository } = JSON.parse(manifest) as PackageManifestRepository;
  const url = typeof repository === "string" ? repository : repository?.url;
  return typeof url === "string" ? /github\.com[/:]([^/\s]+\/[^/\s]+?)(?:\.git)?$/.exec(url)?.[1] ?? null : null;
};

/**
 * The repository (`owner/name`) the tool was installed from, read from the `repository` of its `package.json`, or null when it names none.
 * @param toolRoot the tool folder this instance runs from
 */
export function ownRepositoryOf(toolRoot: string): string | null {
  try {
    return repositoryNameIn(readFileSync(join(toolRoot, "package.json"), "utf8"));
  } catch {
    return null;
  }
}
