// @ts-check
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { log } from "../pool-state.ts";
import type { RunEvent } from "../queue/run-log.ts";
import { commitsHeld } from "../unrouted-waits/running.ts";

/** How long a change merged into a repository other than the tool's has to be released and installed before it reads as installed. */
export const OTHER_REPOSITORY_GRACE_MS = 60 * 60_000;

/** A pull request of a ticket that merged: its address, when, and the commit that merged it when the run log holds it. */
export type Merge = Readonly<{ url: string; at: number; commit?: string }>;

const PULL = /^https:\/\/[^/\s]+\/([^/\s]+\/[^/\s]+)\/pull\/\d+$/;

/**
 * The merges a ticket's run log records. PURE.
 * @param events the ticket's run-log events, when it has any
 */
export const mergesIn = (events: readonly RunEvent[] | undefined): Merge[] => (events ?? []).flatMap((event) => (event.kind === "merged" ? [{ url: event.url, at: event.at, ...(event.commit ? { commit: event.commit } : {}) }] : []));

/** What the reader knows: the tool folder this instance runs from (undefined when it has none), the clock, the merges of a ticket, and which of their commits the running version holds ({@link heldBySweep}). */
export type InstalledReads = Readonly<{ toolRoot: string | undefined; now: () => number; merges: (key: string) => readonly Merge[]; held: ReadonlySet<string> }>;

/**
 * Whether ticket `key`'s change is in a release installed on this host. A verifier run sent at merge would look at the old build.
 * A merge into the tool's own repository counts when the tool folder holds the ticket's acceptance file, or when the running version holds its merge commit: the file is named for the branch, which need not carry the ticket's key.
 * A merge into another repository counts once {@link OTHER_REPOSITORY_GRACE_MS} has passed, since this host cannot read that repository's release process.
 * A ticket whose merges the run log no longer holds reads as installed: the board cannot say the change is not there, and a check that waits for ever helps no one.
 * @param reads what the check reads: the tool folder, the clock, the merges and the commits held
 * @param key the ticket's key
 */
export function isInstalled(reads: InstalledReads, key: string): boolean {
  const merges = reads.merges(key);
  if (merges.length === 0) return true;
  const { toolRoot } = reads;
  const own = toolRoot === undefined ? null : ownRepositoryOf(toolRoot);
  return merges.every((merge) => {
    if (toolRoot !== undefined && isOwn(merge, own)) return holdsChange(toolRoot, key) || (merge.commit !== undefined && reads.held.has(merge.commit));
    return reads.now() - merge.at >= OTHER_REPOSITORY_GRACE_MS;
  });
}

const isOwn = ({ url }: Merge, own: string | null): boolean => own !== null && PULL.exec(url)?.[1] === own;

/** The reasons a history could not be read that the log has said, so each is said once. */
const historySaid = new Set<string>();

/**
 * The {@link InstalledReads.held} of one sweep over the tickets `keys`: git is asked before anything is decided, so it never holds the board's loop, and only about the merges no acceptance file answers for.
 * A history that cannot be read holds nothing, so the file's answer stands, and the log says why once.
 * @param reads the reads of the sweep
 * @param reads.toolRoot the tool folder this instance runs from, when it has one
 * @param reads.merges the merges of a ticket
 * @param keys the tickets the sweep will ask about
 */
export async function heldBySweep({ toolRoot, merges }: Pick<InstalledReads, "toolRoot" | "merges">, keys: Iterable<string>): Promise<ReadonlySet<string>> {
  if (toolRoot === undefined) return new Set();
  const commits = unnamedCommits(toolRoot, merges, keys);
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
    return commits.length === 0 || holdsChange(toolRoot, key) ? [] : commits;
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
 * Whether the tool folder holds the acceptance file of a pull request of ticket `key`: a file of `.acceptance/` named `<key>-…`, `…~<key>-…` or `<word>-<key>-…` (a branch such as `admin/<key>-…` written with a dash for its `/`), in any case.
 * A key later in a name does not count: names mention other tickets.
 * Every pull request of the tool carries one, and a release ships the files of everything merged into it, so the file shows the change is in the release.
 * @param toolRoot the tool folder this instance runs from
 * @param key the ticket's key
 */
export function holdsChange(toolRoot: string, key: string): boolean {
  const dir = join(toolRoot, ".acceptance");
  if (!existsSync(dir)) return false;
  const named = new RegExp(`(?:^(?:[^~-]+-)?|~)${key.toLowerCase()}-`);
  return readdirSync(dir).some((name) => named.test(name.toLowerCase()));
}

/**
 * The repository (`owner/name`) the tool was installed from, read from the `repository` of its `package.json`, or null when it names none.
 * @param toolRoot the tool folder this instance runs from
 */
export function ownRepositoryOf(toolRoot: string): string | null {
  try {
    const { repository } = JSON.parse(readFileSync(join(toolRoot, "package.json"), "utf8")) as { repository?: { url?: unknown } | string };
    const url = typeof repository === "string" ? repository : repository?.url;
    return typeof url === "string" ? /github\.com[/:]([^/\s]+\/[^/\s]+?)(?:\.git)?$/.exec(url)?.[1] ?? null : null;
  } catch {
    return null;
  }
}
