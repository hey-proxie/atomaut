// @ts-check
/**
 * Whether the step a finding asks for has happened since (HEY-265): "after #2561 merges, install it" is no work once the installed release holds #2561. ONLY PROOF DROPS A FINDING. Whatever cannot be read is unknown, and the finding is
 * kept: filing a finished step costs one needless ticket, and dropping an unfinished one loses it.
 *
 * `isInstalled` (`../after-merge/installed.ts`) is not proof here: it answers true for a ticket with no known merges, and an hour after a merge into any other repository. This asks for the pull request's own ticket in the run log, and
 * for that ticket's change in this tool's installed release.
 */
import { hasAcceptanceFile, mergesIn, ownRepositoryOf } from "../after-merge/installed.ts";
import { pullLabel } from "../board-view/pull-label.ts";
import { repositorySlugOf, isSamePull } from "../board-view/pull-url.ts";
import type { CodeHost } from "../../plugins/contracts/code-host.ts";
import type { RunEvent } from "../queue/run-log.ts";
import type { Finding, Step } from "./found.ts";

/** What the reads need: the run log by ticket key, the code host, and the folder of the installed release. */
export type StepReads = Readonly<{ runLog: Readonly<Record<string, readonly RunEvent[]>>; codeHost: Pick<CodeHost, "readPullMerge">; toolRoot: () => string }>;

/** What an install asks for, as the narrow pattern reads it: the thing itself or the host it goes on, and never a longer phrase such as "update the host docs". */
const INSTALLED_THING = String.raw`(?:it|them|(?:(?:the|this|that|every|each)\s+)?(?:new\s+)?(?:release|version|tool|board|host|agents host|atomaut|agent-org))`;
const INSTALL = String.raw`(?:install|update|upgrade)\s+${INSTALLED_THING}`;
const AFTER_MERGE = String.raw`after\s+#(\d+)\s+(?:merges|is merged|lands)`;
/** "after #N merges, install it", or "install it after #N merges": the asking verb starts its clause, so "after #N merges, the update fails" is a defect and not a step. */
const ASKS_INSTALL: readonly RegExp[] = [
  new RegExp(String.raw`\b${AFTER_MERGE}\s*[,:;]?\s*(?:then\s+)?${INSTALL}(?=\s*(?:$|[.,;:(]|(?:on|to|in|so|and)\b))`, "i"),
  new RegExp(String.raw`(?:^|:\s*)${INSTALL}(?:\s+on\s+[^,;:]+)?\s+${AFTER_MERGE}`, "i"),
];

/**
 * Why the finding `found` is dropped, in words, or null when its step has not provably happened or it asks for none.
 * @param reads the run log, the code host and the installed release
 * @param found the finding
 * @param repos the repositories its run worked in, as clone names or `owner/name`
 */
export async function happenedWords(reads: StepReads, found: Pick<Finding, "title" | "step" | "severity">, repos: readonly string[]): Promise<string | null> {
  const step = found.step ?? stepInTitle(reads, found, repos);
  if (step === null) return null;
  if (step.needs === "installed") return isInInstalledRelease(reads, step.after) ? `the board: ${pullLabel(step.after)} is merged and in the installed release` : null;
  return (await isMergedPull(reads, step.after)) ? `the board: ${pullLabel(step.after)} is merged` : null;
}

/**
 * The step the title of `found` asks for, or null: read only by {@link ASKS_INSTALL}, never for a finding marked as a defect, and only when exactly one merged pull request of the run log has that number in one of `repos`. PURE.
 * @param reads the run log
 * @param found the finding
 * @param repos the repositories its run worked in
 */
function stepInTitle(reads: Pick<StepReads, "runLog">, found: Pick<Finding, "title" | "severity">, repos: readonly string[]): Step | null {
  if (found.severity === "defect" || found.severity === "silent-failure") return null;
  const number = ASKS_INSTALL.map((pattern) => pattern.exec(found.title)?.[1]).find((each) => each !== undefined);
  if (number === undefined) return null;
  const merged = new Set(Object.values(reads.runLog).flatMap(mergesIn).map(({ url }) => url).filter((url) => url.endsWith(`/pull/${number}`) && isInOneOf(url, repos)));
  const [after] = merged;
  return merged.size === 1 ? { after, needs: "installed" } : null;
}

/**
 * Whether the pull request at `url` is in one of `repos`. PURE.
 * @param url the pull request's address
 * @param repos repositories as clone names or `owner/name`
 */
function isInOneOf(url: string, repos: readonly string[]): boolean {
  const slug = repositorySlugOf(url)?.toLowerCase();
  return slug !== undefined && repos.some((repo) => slug === repo.toLowerCase() || slug.endsWith(`/${repo.toLowerCase()}`));
}

/**
 * Whether the pull request at `url` has merged: the run log records it, or the code host says so. A host that cannot be asked is no yes.
 * @param reads the run log and the code host
 * @param url the pull request's address
 */
async function isMergedPull(reads: StepReads, url: string): Promise<boolean> {
  return ticketsMerging(reads, url).length > 0 || isMergedOnHost(reads, url);
}

/**
 * Whether the code host says that the pull request at `url` has merged. A host that cannot be asked is no yes.
 * @param reads the code host
 * @param url the pull request's address
 */
async function isMergedOnHost(reads: StepReads, url: string): Promise<boolean> {
  try {
    return (await reads.codeHost.readPullMerge?.(url))?.state === "merged";
  } catch {
    return false;
  }
}

/**
 * Whether the installed release of this tool holds the merged pull request at `url`: it is of the tool's own repository, one ticket of the run log merged it, and the release holds that ticket's change. A ticket that merged more than one
 * pull request there proves nothing, since the release may hold only the first.
 * @param reads the run log and the installed release
 * @param url the pull request's address
 */
function isInInstalledRelease(reads: StepReads, url: string): boolean {
  const root = reads.toolRoot();
  const own = ownRepositoryOf(root)?.toLowerCase();
  if (own === undefined || repositorySlugOf(url)?.toLowerCase() !== own) return false;
  const [key, ...others] = ticketsMerging(reads, url);
  if (key === undefined || others.length > 0) return false;
  const mergedThere = new Set(mergesIn(reads.runLog[key]).map((merge) => merge.url.toLowerCase()).filter((each) => repositorySlugOf(each) === own));
  return mergedThere.size === 1 && hasAcceptanceFile(root, key);
}

/**
 * The keys of the tickets whose run log records the merge of the pull request at `url`. PURE.
 * @param reads the run log
 * @param url the pull request's address
 */
const ticketsMerging = (reads: Pick<StepReads, "runLog">, url: string): string[] =>
  Object.entries(reads.runLog).filter(([, events]) => mergesIn(events).some((merge) => isSamePull(merge.url, url))).map(([key]) => key);
