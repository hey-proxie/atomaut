/**
 * How far a checkout is behind origin's default branch, by git alone (HEY-247). "Behind for" is the age of the OLDEST FIRST-PARENT COMMIT that `HEAD` lacks: it measures how long main has been ahead of the checkout, and it
 * needs no memory, so a board restart loses nothing. The mover and the alert both read it, and neither fetches here.
 */
import type { Git } from "../worktree-ready/worktree.ts";

/** How many commits `HEAD` lacks of a ref, and when (ms) the oldest first-parent one of them was committed. */
export type Behind = Readonly<{ commits: number; since: number }>;

/**
 * What `HEAD` of `checkout` lacks of `ref`, or `null` when it lacks nothing.
 * @param git git in a folder
 * @param checkout the checkout's folder
 * @param ref the ref to compare with, `origin/main`
 */
export async function behindOf(git: Git, checkout: string, ref: string): Promise<Behind | null> {
  const oldest = (await git(checkout, ["log", "--first-parent", "--reverse", "--format=%ct", `HEAD..${ref}`])).split("\n")[0].trim();
  if (oldest === "") return null;
  const commits = Number((await git(checkout, ["rev-list", "--count", `HEAD..${ref}`])).trim());
  return { commits, since: Number(oldest) * 1000 };
}

/**
 * Whether `HEAD` of `checkout` is detached.
 * @param git git in a folder
 * @param checkout the checkout's folder
 */
export const isDetached = (git: Git, checkout: string): Promise<boolean> => git(checkout, ["symbolic-ref", "--quiet", "HEAD"]).then(() => false, () => true);

/**
 * How many commits `HEAD` holds that `ref` lacks: the work that detaching at `ref` would leave on no branch.
 * @param git git in a folder
 * @param checkout the checkout's folder
 * @param ref the ref to compare with
 */
export async function aheadOf(git: Git, checkout: string, ref: string): Promise<number> {
  return Number((await git(checkout, ["rev-list", "--count", `${ref}..HEAD`])).trim());
}

/**
 * The ref of origin's default branch as `checkout` knows it, without asking origin: the one `record` kept, else what `origin/HEAD` names, else `origin/main`. `null` when `checkout` has none of them.
 * @param git git in a folder
 * @param checkout the checkout's folder
 * @param recorded the ref the last pass compared with, when there is one
 */
export async function knownOriginRef(git: Git, checkout: string, recorded: string | null): Promise<string | null> {
  const named = recorded ?? (await git(checkout, ["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"]).then((out) => out.trim(), () => "origin/main"));
  return git(checkout, ["rev-parse", "--verify", "--quiet", `${named}^{commit}`]).then(() => named, () => null);
}
