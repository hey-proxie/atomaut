import type { AsyncGh } from "../index.types.ts";
import { pullOf } from "../pulls/pull-feedback/pull-address.ts";
import type { PullAddress } from "./index.types.ts";
import type { RetargetSweep, SyncRetargetSweep } from "./stack-retarget.types.ts";
import { baseKindOf, isBranchLookupNeeded, isComparisonNeeded } from "./stack-retarget/base-kind.ts";
import type { BaseKind } from "./stack-retarget/base-kind.types.ts";
import { branchHeadOf, defaultBranchOf, headPulls, onDefaultBranch, readPull } from "./stack-retarget/base-reads.ts";
import { firstLine } from "./stack-retarget/first-line.ts";
import { GONE, MERGED, moveOff } from "./stack-retarget/move-base.ts";
import { driven, drivenAsync } from "./stack-retarget/step-drivers.ts";
import type { Step } from "./stack-retarget/steps.types.ts";

/**
 * The sweep that moves stacked pull requests off a base they can no longer merge into. `stack-retarget/` holds what is read of a base, the kind it comes to, the move itself and the two ways the steps are run.
 */

/**
 * The sweep against a synchronous `gh`: the note each open pull request in `urls` needs (see {@link retargetSteps}). Every call goes through the `gh` it is handed, which is the instance's, with the workers' account.
 * @param args the sweep's `gh` and the rest of the sweep
 * @param args.gh the synchronous `gh` the calls go through
 * @param args.urls the pull requests' addresses
 * @param args.previous the note each pull request had from the last sweep
 * @param args.stacked the branches the blockers' pull requests are on
 * @param args.defaults each repository's default branch, read once for the sweep
 * @param args.log writes a line for each move and each failure
 */
export function sweepRetargets({ gh, ...sweep }: SyncRetargetSweep): Record<string, string> {
  return driven(retargetSteps(sweep), gh);
}

/**
 * {@link sweepRetargets} without holding the process still: the same rules, asked of GitHub through an asynchronous `gh`, so the instance's loop is not held while GitHub answers.
 * @param sweep the sweep to run
 * @param gh the asynchronous `gh` the calls go through
 */
export function sweepRetargetsAsync(sweep: RetargetSweep, gh: AsyncGh): Promise<Record<string, string>> {
  return drivenAsync(retargetSteps(sweep), gh);
}

/**
 * The steps of one `sweep` (see the note above): the note each open pull request in `urls` needs, by URL, after the retargets that are due are made. A merged base is moved
 * to the default branch, and so is a base whose branch is gone with nothing merged from it: a pull request cannot merge into a deleted branch, and nothing is lost, since its
 * diff against the default branch carries the gone branch's commits for its own review to read. A retarget that fails is a note, tried again on the next sweep. A pull request
 * whose base is not one of `stacked` is none of the board's to move, and is left alone. A pull request
 * that cannot be read keeps the note it had (`previous`), and is asked again on the next sweep. A pull request with no note needs nothing said. Its head is never touched.
 * Each repository's default branch is read once and kept in `defaults`; each move is written to `log`.
 * A stacked pull request keeps its blocker's branch as its base, and GitHub does not retarget it when the blocker squash-merges without deleting that branch, so it stays aimed at a dead branch.
 * @param sweep the sweep to run: its urls, its notes so far, its stacked bases, its defaults and its log
 */
function* retargetSteps(sweep: RetargetSweep): Step<Record<string, string>> {
  const notes: Record<string, string> = {};
  for (const url of sweep.urls) {
    const note = yield* noteOfUrl(url, sweep);
    if (note !== undefined) notes[url] = note;
  }
  return notes;
}

/**
 * The note the pull request at `url` needs in the `sweep`, or undefined for one that is not a GitHub pull request or needs none.
 * @param url the pull request's address
 * @param sweep the sweep the note is for
 */
function* noteOfUrl(url: string, sweep: RetargetSweep): Step<string | undefined> {
  const pull = pullOf(url);
  return pull === null ? undefined : yield* noteOrKept(url, pull, sweep);
}

/**
 * The note of the pull request at `url`, which is `pull`, in the `sweep`; for one that cannot be read, the note it had (`previous`), and a line to `log` that the next sweep asks again.
 * @param url the pull request's address
 * @param pull the pull request's address, as `pullOf` reads it
 * @param sweep the sweep the note is for
 */
function* noteOrKept(url: string, pull: PullAddress, sweep: RetargetSweep): Step<string | undefined> {
  try {
    return yield* noteOfOpenPull(url, pull, sweep);
  } catch (error) {
    if (sweep.onUnread === undefined) sweep.log(`${url}: its base could not be checked, so the next sweep asks again (${firstLine(error)})`);
    else sweep.onUnread(url, firstLine(error));
    return sweep.previous[url];
  }
}

/**
 * The note of the pull request at `url`, which is `pull`, once its base is moved off a merged or gone branch: undefined for one that is not open, not on a stacked base, whose base needs no move, or whose move worked. Throws when a read is refused. The sweep's `stacked` bases, its `defaults` and its `log` are the ones of {@link retargetSteps}.
 * @param url the pull request's address
 * @param pull the pull request's address, as `pullOf` reads it
 * @param sweep the sweep the note is for
 * @param sweep.stacked the bases the run was stacked on
 * @param sweep.defaults each repository's default branch
 * @param sweep.log writes a line for each move
 */
function* noteOfOpenPull(url: string, pull: PullAddress, { stacked, defaults, log }: RetargetSweep): Step<string | undefined> {
  const repository = `${pull.owner}/${pull.repo}`;
  const current = yield* readPull(url);
  if (current.state !== "OPEN") return undefined;
  if (!stacked.has(current.base)) return undefined;
  const defaultBranch = yield* rememberedDefaultBranch(repository, defaults);
  const kind = yield* kindOfBase(repository, current.base, defaultBranch);
  if (["current", "kept", "ahead"].includes(kind)) return undefined;
  return yield* moveOff({ url, base: current.base, defaultBranch, ...(kind === "gone" ? GONE : MERGED) }, log);
}

function* rememberedDefaultBranch(repository: string, defaults: RetargetSweep["defaults"]): Step<string> {
  const branch = defaults.get(repository) ?? (yield* defaultBranchOf(repository));
  defaults.set(repository, branch);
  return branch;
}

function* kindOfBase(repository: string, base: string, defaultBranch: string): Step<BaseKind> {
  const heads = base === defaultBranch ? [] : yield* headPulls(repository, base);
  const branchHead = isBranchLookupNeeded({ base, defaultBranch, heads }) ? yield* branchHeadOf(repository, base) : undefined;
  const onDefault = branchHead !== undefined && isComparisonNeeded({ heads, branchHead }) ? yield* onDefaultBranch(repository, defaultBranch, branchHead) : false;
  return baseKindOf({ base, defaultBranch, heads, branchHead, isHeadOnDefault: () => onDefault });
}
