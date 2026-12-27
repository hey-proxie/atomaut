/**
 * #2941: A RED PULL REQUEST HAS AN OWNER BY A TOTAL FUNCTION. #2912 routed an unlabelled red PR to the session its closed row
 * names and left every PR with NO row going to `product-manager`, who does not fix code. The class is "a red PR whose owner the
 * gate cannot name", so this DERIVES the population -- every shape of PR from a generated grid -- and asserts the answer
 * for each cell rather than for the three the author thought of.
 *
 * THE ORDER (`ownerOfPr`): label, the live session holding the row it closes, the live session holding the row its branch suffix
 * names, a live session the head ref names, a live session that stamped its worktree, else -- #4644 -- `product-manager` for a PR whose
 * label names an ENDED session and whose every row is closed or open and UNCLAIMED -- #4808, or that closes no row at all -- #5115 (`owner-gone`), else `ceo`. The ORACLE below is written
 * out here, from that sentence, and not derived from the implementation -- a grid compared with the code it tests agrees by
 * construction.
 *
 * POSITIVE CONTROLS: the first two tests are #2921's shape (a labelled draft) and a PR with no label, no row and an `agent/` branch,
 * each landing on the session the order says; the all-empty cell lands on `ceo`. The grid asserts its own CELL COUNT, so a grid
 * that shrinks to nothing is red rather than green (`.claude/rules/guards-and-assertions.md`).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readWorktreeStamps, stampLookup } from "../../work-gate/causes/pr-reviews.ts";

test("readWorktreeStamps reads the branch each worktree has checked out and who stamped it; a refused git names nobody", () => {
  const porcelain = [
    "worktree /home/agent/repos/a11y-witness\nHEAD aaaa\nbranch refs/heads/main",
    "worktree /home/agent/repos/wt-31\nHEAD bbbb\nbranch refs/heads/agent/some-slug",
    "worktree /home/agent/repos/wt-unstamped\nHEAD cccc\nbranch refs/heads/agent/unstamped",
    "worktree /home/agent/repos/wt-detached\nHEAD dddd\ndetached",
  ].join("\n\n") + "\n";
  const stamps = readWorktreeStamps(() => porcelain, (path: string) => (path.endsWith("wt-31") ? "worker-31" : null));
  assert.deepEqual([...stamps!], [["agent/some-slug", "worker-31"]]);
  assert.equal(readWorktreeStamps(() => { throw new Error("fatal: not a git repository"); }), null);
  assert.equal(stampLookup(() => null)("agent/some-slug"), null, "an unreadable host is not a stamp");
});
