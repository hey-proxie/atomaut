// @ts-check
/**
 * The reads behind {@link bodyRedOf} (HEY-369): the repository's list of body checks on its default branch, and the run the failed checks are of. A read that fails answers `other`, which the board handles as it always has.
 */
import { attemptAsync } from "../../lib/attempt.ts";
import type { PullFeedback } from "../../plugins/contracts/code-host.ts";
import type { CodeHost } from "../../plugins/contracts/code-host.types.ts";
import { repositorySlugOf } from "../board-view/pull-url.ts";
import { type BodyRed, bodyRedOf, namesOnlyListed, OTHER_RED, soleRunOf } from "./body-rerun.ts";
import { BODY_CHECKS_PATH, type BodyChecks, parseBodyChecks } from "./list.ts";

/** How long a list that was read is kept, a repository that has none included: 10 minutes. */
export const LIST_KEPT_MS = 10 * 60_000;

type Kept = Readonly<{ at: number; list: BodyChecks | null }>;

/** The lists read, per code host and repository. */
const LISTS = new WeakMap<CodeHost, Map<string, Kept>>();

/** What the reads are made through: the code host and the clock. */
type Reads = Readonly<{ codeHost: CodeHost; now: () => number }>;

/**
 * What the red checks of the pull request at `url` are, by its `feedback`.
 * @param reads the code host and the clock
 * @param url the pull request's address
 * @param feedback what the board read of the pull request
 */
export async function readBodyRed(reads: Reads, url: string, feedback: PullFeedback): Promise<BodyRed> {
  const repository = repositorySlugOf(url);
  const runId = soleRunOf(feedback.failures);
  if (repository === null || runId === null || feedback.bodyEditedAt === undefined) return OTHER_RED;
  const list = await readList(reads, repository);
  if (list === null || !namesOnlyListed(list, feedback.failures)) return OTHER_RED;
  const run = await attemptAsync(async () => (await reads.codeHost.readCiRun?.(repository, runId)) ?? null);
  return run.ok && run.value !== null ? bodyRedOf({ list, feedback, run: run.value, now: reads.now() }) : OTHER_RED;
}

/** The body checks `repository` lists, read through `codeHost` and kept by the time `now` gives, or null when it lists none or they could not be read. */
async function readList({ codeHost, now }: Reads, repository: string): Promise<BodyChecks | null> {
  const lists = LISTS.get(codeHost) ?? new Map<string, Kept>();
  LISTS.set(codeHost, lists);
  const kept = lists.get(repository);
  if (kept !== undefined && now() - kept.at < LIST_KEPT_MS) return kept.list;
  const read = await attemptAsync(async () => (await codeHost.readRepoPath?.(repository, BODY_CHECKS_PATH)) ?? null);
  if (!read.ok || read.value === null) return null;
  const list = read.value.kind === "file" ? parseBodyChecks(read.value.text) : null;
  lists.set(repository, { at: now(), list });
  return list;
}
