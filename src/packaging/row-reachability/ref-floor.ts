/**
 * The ref-population floor of the row-reachability walk: how many remote branches besides `main` a checkout holds, and whether the search read them. The verdicts take their counts as arguments, so both outcomes can be driven from a test.
 */
import { execFileSync } from "node:child_process";

import type { RefPopulationCounts, RemoteRefsGiven } from "./ref-floor.types.ts";

/**
 * #1064: THE REF POPULATION, AND WHY ITS FLOOR NEEDS THE SAME TREATMENT `origin/main` GOT.
 *
 * The floor below asserts `examined.refs > 0`, and #772 added it for a reason that is still right: `const
 * refs = []` keeps the spelling, keeps the count, and reports zero for every row for ever. **An empty
 * population must not read as a clean result.**
 *
 * But it was asserting against an environment CI does not have. `actions/checkout` fetches the pull
 * request's ref and its base -- not the other ~290 `origin/agent/*` -- so the count is legitimately zero
 * and the test failed on the checkout rather than on the code. Measured: `docs` was red on #1057 (whose
 * tree predates #1056) and on #1062, both `not ok 2078`, and #1057 MERGED through it.
 *
 * So: the sibling of `skipsWithoutOriginMain`, one population along. A ref population it cannot have is
 * not a result it can assert on either.
 *
 * WHAT MAKES THE READ NON-CIRCULAR, AND MY FIRST ANSWER WAS WRONG. I wrote that this asks "a different
 * question", and it did -- through a BYTE-IDENTICAL invocation and filter:
 *
 *     the subject   git for-each-ref --format=%(refname:short) refs/remotes/origin   (row-reachability.ts)
 *                     .filter(r => r && r !== "origin/main" && !r.startsWith("origin/HEAD"))
 *     the guard     the same command, the same filter
 *
 * worker-capture reviewing #1070: **circular with an extra step, and the step is zero-width.** A defect in
 * `unmergedRefs` -- a wrong refspec, a filter eating too much -- makes the subject see zero AND this
 * report zero available, and the test then SKIPS BY NAME saying the checkout cannot hold a population,
 * when the truth is the function under test cannot see the population that is there. **A skip nobody can
 * second-guess reports as "not applicable".**
 *
 * So it takes a DIFFERENT ROUTE to the same store. `git branch -r` and `for-each-ref refs/remotes/origin`
 * read the same refs and do not agree on how many there are -- measured here, 313 against 302, because
 * `branch -r` renders the `origin/HEAD -> origin/main` symref as a line and formats differently. **The
 * assertion is not that the counts match; it is that a route the subject does not use also finds refs
 * here.** Two commands cannot both be wrong in the same way, which is the only property this needs.
 *
 * The class it protects against is a wrong invocation, not a corrupt ref database -- if the store itself
 * is unreadable both routes return nothing and the skip is then correct.
 *
 * AND A NOTE ON THE NAME, because the message below inherits it. `unmergedRefs()` enumerates
 * `refs/remotes/origin` minus `origin/main` and `origin/HEAD` -- it never asks whether anything is
 * MERGED. A branch fully landed on main is in that list. The floor's own failure text says "this checkout
 * has unmerged remote branches", which is a claim the function does not compute; this file cannot fix the
 * name (out of #1064's Region) and will not repeat it.
 * @param given the options
 * @param given.run the listing of remote branches, `git branch -r` by default
 */
export function remoteRefsBesidesMain(
  { run = defaultRemoteBranchListing }: RemoteRefsGiven = {},
): number {
  try {
    return run().split("\n").map((r) => r.trim())
      .filter((r) => r && r !== "origin/main" && !r.startsWith("origin/HEAD")).length;
  } catch {
    return 0;
  }
}

/** DELIBERATELY NOT the subject's `for-each-ref` -- see the header above for why the difference is the
 *  whole point. `branch -r` indents and renders the HEAD symref as `origin/HEAD -> origin/main`. */
export const defaultRemoteBranchListing = (): string =>
  execFileSync("git", ["branch", "-r"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

/**
 * #1064: `"skip"` when the checkout cannot hold a population, `"held"` when the floor is satisfied,
 * `"vacuous"` when there is a population to search and the search returned nothing.
 *
 * PURE, so both directions are drivable. A skip proved only by running in an environment that happens to
 * lack refs is a skip proved to be quiet, which is the defect this row is about wearing a different hat.
 * @param given the counts to judge
 * @param given.available the remote-tracking branches besides main
 * @param given.examined the refs the search read, or undefined when none was reported
 */
export function refPopulationVerdict(
  { available, examined }: RefPopulationCounts,
): "skip" | "held" | "vacuous" {
  if (available === 0) return "skip";
  return examined !== undefined && examined > 0 ? "held" : "vacuous";
}

/**
 * Reported at RUN time and never as a `{ skip }` option, for `skipsWithoutOriginMain`'s reason: a skipped
 * test is invisible in an ordinary run and reads as "not applicable", and this one is skipped for a reason
 * a reader needs.
 * @param available the remote-tracking branches besides main
 * @param given the options
 * @param given.warn where the skip message is written
 */
export function refFloorSkipped(available: number, { warn = console.error } = {}): boolean {
  if (available > 0) return false;
  warn("SKIPPED, ref-population floor only (this checkout holds no remote-tracking branch under "
    + "`origin/` besides main, as a CI checkout does not): a zero here is explained by the checkout, so "
    + "the floor can tell nothing from it. The rest of this test still ran.");
  return true;
}
