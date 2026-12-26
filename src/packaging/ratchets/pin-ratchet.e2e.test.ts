// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- a throwaway repository in a temporary directory; nothing here reaches `gh`
/**
 * (#3232) The half of the ratchet's tests (`pin-ratchet.test.ts`) in which GIT'S OWN MERGE is the subject: two branches that each add one entry are merged in both orders, with no textual conflict,
 * and each merge result is judged against its first parent. The repository is built once; each order is merged in a copy of it, once, and the two forms read the same results.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { judgePin } from "../../lib/test-runs/pin-ratchet.ts";
import { copiedRepository } from "../../lib/test-runs/copied-repository-fixture.ts";
import { fixtureGit } from "../../lib/git/git-fixture.ts";
import { declarationsIn, LEGACY_EXACT, QUEUE, scan, writeEntry, writeSeed } from "./pin-ratchet.test.support.ts";

const commit = (directory: string, message: string): void => {
  fixtureGit(directory, "add", "-A");
  fixtureGit(directory, "commit", "-q", "-m", message);
};

const twoBranches = copiedRepository("pin-ratchet-pair-", (directory) => {
  fixtureGit(directory, "init", "-q", "-b", "main");
  writeSeed(directory);
  commit(directory, "seed");
  for (const name of ["c", "p"]) branchAdding(directory, name);
  fixtureGit(directory, "checkout", "-q", "main");
  return { directory };
});

function branchAdding(directory: string, name: string): void {
  fixtureGit(directory, "checkout", "-q", "-b", `adds-${name}`, "main");
  writeEntry(directory, name);
  commit(directory, `add ${name}`);
}

const merged = new Map<string, ReturnType<typeof mergeInOrder>>();
function resultsOf(order: string[]): ReturnType<typeof mergeInOrder> {
  const key = order.join(',');
  const found = merged.get(key) ?? mergeInOrder(order);
  merged.set(key, found);
  return found;
}

/** Merge `branches` into `main` one after another, returning each merge result's verdicts. */
function mergeInOrder(branches: string[]) {
  const { directory } = twoBranches();
  return branches.map((branch) => {
    fixtureGit(directory, "merge", "-q", "--no-ff", "-m", `merge ${branch}`, branch);
    const ratchet = judgePin({ repo: directory, paths: ["pop"], scan, current: scan(directory), declared: declarationsIn(directory), env: QUEUE });
    return { branch, ratchet, legacy: LEGACY_EXACT(directory), population: scan(directory) };
  });
}

for (const order of [["adds-c", "adds-p"], ["adds-p", "adds-c"]]) {
  test(`two changes that each add one declared entry: the RATCHET is green at both merges, ${order.join(" then ")}`, () => {
    const results = resultsOf(order);
    assert.deepEqual(results.map((r) => r.population.length), [4, 5], "the second merge must hold BOTH additions");
    for (const { branch, ratchet } of results) {
      assert.deepEqual(ratchet.undeclared, [], `merge of ${branch}: ${ratchet.judged}`);
      assert.match(ratchet.judged, /^as a ratchet against /);
    }
  });

  test(`the same pair under LEGACY_EXACT is green at the first merge and RED at the second, ${order.join(" then ")}`, () => {
    const [first, second] = resultsOf(order);
    assert.deepEqual(first.legacy, [], "the first merge is an honest single change, green under the old form too");
    assert.equal(second.legacy.length, 1, "both authors changed the total 3 to 4 identically, so it merged to 4 beside a population of 5");
    assert.match(second.legacy[0], /5 entries, 4 recorded/);
  });
}
