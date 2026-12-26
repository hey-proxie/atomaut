// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- `gatherChanges` takes `git` as a seam and reads the fake code host (A11-160, step 9), so nothing here reaches the real `gh`.
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { buildLedger, gatherChanges, judgeChange } from "../../failures/hand-fix-ledger.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { fakePull } from "../../plugins/fakes/pulls/code-host-pulls.ts";

afterEach(() => forgetActivation());

const MERGE = "m".repeat(40);
const OLD = "a".repeat(40);
const BRANCH = "b".repeat(40);
const HEAD = "h".repeat(40);
const SINCE = new Date("2026-09-03T00:00:00Z");
const NOW = new Date("2026-10-17T00:00:00Z");

/**
 * One merged pull request, #77, whose GraphQL author is null (an Actions token opened it), and whose branch carries
 * one commit per entry of `carried`, each with that login (null: an unlinked email GitHub resolves to no account).
 * A null author is silence, not an actor: the carried commits' logins are the only witnesses, and a change with none stays UNREAD.
 *
 * @param carried one login per carried commit, null for an unlinked email
 */
function changesOf(carried: (string | null)[]) {
  const shas = carried.map((_, i) => `${"c".repeat(39)}${i}`);
  const git = (commandArguments: string[]) => {
    if (commandArguments[0] === "rev-parse") return HEAD;
    if (commandArguments[0] === "log" && commandArguments.includes("--first-parent")) {
      return `${MERGE}\t${OLD} ${BRANCH}\t2026-10-10T10:00:00+00:00\tMerge pull request #77 from a11ign/agent/x\n`;
    }
    if (commandArguments[0] === "log" && commandArguments[1] === `${OLD}..${BRANCH}`) return shas.map((sha) => `${sha}\n`).join("");
    throw new Error(`unexpected git ${commandArguments.join(" ")}`);
  };
  const host = createFakeCodeHost();
  substituteCodeHost(host);
  fakePull(host.rowsWorld, 77, { merged: true, mergedAt: "2026-10-10T10:00:00Z", author: null, title: "x", body: "" });
  host.rowsWorld.tail.queue.mainSha = HEAD;
  host.rowsWorld.tail.classes.commitLogins = shas.map((sha, i) => ({ sha, login: carried[i] ?? null }));
  return gatherChanges({ git, repo: "o/r" })({ from: SINCE, to: NOW });
}

test("#1672 (a) a null pull-request author beside an automation commit is not an actor, so the change is not UNREAD", () => {
  const [change] = changesOf(["github-actions[bot]"]);
  assert.equal(change.author, null, "the fixture is a pull request GraphQL reads with author null");
  assert.deepEqual(change.actors, ["github-actions[bot]"], "the null author adds no actor; the carried commit's login is the only witness");
  assert.equal(judgeChange(change).verdict, "clean");
  assert.equal(buildLedger([change]).unread.length, 0);
});

test("#1672 (b) a null pull-request author beside a human commit is counted by that human's login", () => {
  const [change] = changesOf(["DanBeckDev"]);
  assert.equal(change.author, null, "the fixture is a pull request GraphQL reads with author null");
  const ledger = buildLedger([change]);
  assert.equal(ledger.count, 1);
  assert.deepEqual(ledger.entries[0].humans, ["DanBeckDev"]);
});

test("#1672 (c) POSITIVE CONTROL: a null author with no carried login, or with no carried commit, stays UNREAD", () => {
  const [unlinked] = changesOf([null]);
  assert.equal(unlinked.author, null, "the fixture is a pull request GraphQL reads with author null");
  assert.equal(judgeChange(unlinked).verdict, "unread", "an unlinked-email commit is still unread");
  const [empty] = changesOf([]);
  assert.equal(empty.author, null, "the fixture is a pull request GraphQL reads with author null");
  assert.deepEqual(empty.actors, [], "a merge that carried no commit has no actor at all");
  assert.equal(judgeChange(empty).verdict, "unread", "absence is not zero: no witness at all stays unread");
});
