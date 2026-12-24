// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- real temporary git repositories made with the test fixture's own git; nothing reaches the network or `gh`
/**
 * test fixture: an origin with a `main`, and a project checkout cloned from it and detached, as the a11ign host's was (HEY-247)
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixtureGit } from "../../lib/git-fixture.ts";
import { tmpDir } from "../../lib/tmp-fixture.ts";
import { defaultGit } from "../worktree-ready/worktree.ts";

/** An origin, a clone of it that is the project's `checkout`, and a function that commits a file to origin's `main` and answers that commit's time in ms. */
export type CheckoutFixture = Readonly<{ origin: string; checkout: string; pushCommit: (name: string) => number }>;

/**
 * Make the fixture: origin's `main` holds one commit and `checkout` is detached at it.
 * @returns the folders, and the committing function
 */
export function checkoutFixture(): CheckoutFixture {
  const origin = tmpDir("project-checkout-origin-");
  fixtureGit(origin, "init", "--quiet", "--bare", "-b", "main");
  const pushCommit = committerTo(origin);
  pushCommit("first");
  const checkout = join(tmpDir("project-checkout-clone-"), "project");
  fixtureGit(tmpDir("project-checkout-cwd-"), "clone", "--quiet", origin, checkout);
  fixtureGit(checkout, "checkout", "--quiet", "--detach", "origin/main");
  return { origin, checkout, pushCommit };
}

/**
 * A function that commits a file to the `main` of `origin` from a work tree of its own.
 * @param origin the bare origin
 * @returns the function: it answers the commit's time in ms
 */
function committerTo(origin: string): (name: string) => number {
  const work = tmpDir("project-checkout-work-");
  fixtureGit(work, "init", "--quiet", "-b", "main");
  fixtureGit(work, "remote", "add", "origin", origin);
  return (name) => {
    writeFileSync(join(work, name), name);
    fixtureGit(work, "add", name);
    fixtureGit(work, "commit", "--quiet", "-m", name);
    fixtureGit(work, "push", "--quiet", "origin", "main");
    return Number(fixtureGit(work, "log", "-1", "--format=%ct").trim()) * 1000;
  };
}

/** The commit `HEAD` is at in `checkout`, its folder. */
export const headOf = (checkout: string): string => fixtureGit(checkout, "rev-parse", "HEAD").trim();

/** The commit that `ref` names in `checkout`: `checkout` is its folder. */
export const refOf = (checkout: string, ref: string): string => fixtureGit(checkout, "rev-parse", ref).trim();

/** The seam `git`, as the pass runs it. */
export const git = defaultGit;
