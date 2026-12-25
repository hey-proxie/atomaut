/**
 * How far a checkout is behind origin's default branch, by git alone (HEY-247). "Behind for" is the age of the OLDEST FIRST-PARENT COMMIT that `HEAD` lacks: it measures how long main has been ahead of the checkout, and it
 * needs no memory, so a board restart loses nothing. The mover and the alert both read it, and neither fetches here.
 */
import type { Git } from "../worktree-ready/index.types.ts";
import type { Behind } from "./behind.types.ts";

/**
 * What `HEAD` of `checkout` lacks of `ref`, or `null` when it lacks nothing.
 * @param git git in a folder
 * @param checkout the checkout's folder
 * @param ref the ref to compare with, `origin/main`
 */
export async function behindOf(git: Git, checkout: string, ref: string): Promise<Behind | null> {
  const log = await git(checkout, ["log", "--first-parent", "--reverse", "--format=%ct", `HEAD..${ref}`]);
  const oldest = log.split("\n", 1)[0].trim();
  if (oldest === "") return null;
  const count = await git(checkout, ["rev-list", "--count", `HEAD..${ref}`]);
  return { commits: Number(count.trim()), since: Number(oldest) * 1000 };
}

/**
 * Whether `HEAD` of `checkout` is detached.
 * @param git git in a folder
 * @param checkout the checkout's folder
 */
export async function isDetached(git: Git, checkout: string): Promise<boolean> {
  try {
    await git(checkout, ["symbolic-ref", "--quiet", "HEAD"]);
    return false;
  } catch {
    return true;
  }
}

/**
 * How many commits `HEAD` holds that `ref` lacks: the work that detaching at `ref` would leave on no branch.
 * @param git git in a folder
 * @param checkout the checkout's folder
 * @param ref the ref to compare with
 */
export async function aheadOf(git: Git, checkout: string, ref: string): Promise<number> {
  const count = await git(checkout, ["rev-list", "--count", `${ref}..HEAD`]);
  return Number(count.trim());
}

/**
 * The ref of origin's default branch as `checkout` knows it, without asking origin: the one `record` kept, else what `origin/HEAD` names, else `origin/main`. `null` when `checkout` has none of them.
 * @param git git in a folder
 * @param checkout the checkout's folder
 * @param recorded the ref the last pass compared with, when there is one
 */
export async function knownOriginRef(git: Git, checkout: string, recorded: string | null): Promise<string | null> {
  const named = recorded ?? (await originDefaultRef(git, checkout));
  try {
    await git(checkout, ["rev-parse", "--verify", "--quiet", `${named}^{commit}`]);
    return named;
  } catch {
    return null;
  }
}

/**
 * What `origin/HEAD` names in `checkout`, or `origin/main` when it names nothing.
 * @param git git in a folder
 * @param checkout the checkout's folder
 */
async function originDefaultRef(git: Git, checkout: string): Promise<string> {
  try {
    const named = await git(checkout, ["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"]);
    return named.trim();
  } catch {
    return "origin/main";
  }
}
