// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- `run` answers from a recorded table: no GitHub CLI runs
import { test } from "node:test";
import { isArmedPull, isCrossRepositoryPull, isMergedPull, openPullRequestsQueryArguments, readOpenPullNodes, readOutsideArmListed, readSweepFacts } from "./sweep-reads.ts";
import { recording } from "./recording-run.test.support.ts";
import assert from "node:assert/strict";

/** A `gh` runner that is refused with a 502. */
const refusingRun = () => recording(new Error("HTTP 502")).run;

const REPO = "a11ign/agent-org";

test("#2004: the candidate read is one GraphQL list of the open pull requests against main, 100 at most, with every field the armed rule decides on", () => {
  const arguments_ = openPullRequestsQueryArguments(REPO);
  assert.deepEqual(arguments_.slice(0, 2), ["api", "graphql"]);
  assert.ok(arguments_.includes("o=a11ign") && arguments_.includes("r=agent-org") && arguments_.includes("b=main") && arguments_.includes("limit=100"), arguments_.join(" "));
  assert.match(arguments_.find((argument) => argument.startsWith("query="))!, /states:OPEN,baseRefName:\$b,first:\$limit\)\{nodes\{number isDraft merged autoMergeRequest\{enabledAt\} mergeQueueEntry\{state\}\}\}/,
    "dropping mergeQueueEntry makes the rule answer false for every pull request in the queue (#2004)");
  assert.deepEqual(arguments_.slice(-2), ["--jq", ".data.repository.pullRequests.nodes"]);
});

test("the candidates are read through the run the caller hands, and a refused or unparseable read THROWS", () => {
  const read = recording([{ number: 4, isDraft: false, merged: false, autoMergeRequest: null, mergeQueueEntry: null }]);
  assert.deepEqual(readOpenPullNodes({ repo: REPO, run: read.run }), [{ number: 4, isDraft: false, merged: false, autoMergeRequest: null, mergeQueueEntry: null }]);
  assert.deepEqual(read.asked, [openPullRequestsQueryArguments(REPO)]);
  assert.throws(() => readOpenPullNodes({ repo: REPO, run: refusingRun() }), /HTTP 502/);
  assert.throws(() => readOpenPullNodes({ repo: REPO, run: recording("<html>").run }));
});

test("#1306: whether a pull request merged is one REST read of `merged`, true only for the literal true; and whether it is armed is the armed rule over one GraphQL read", () => {
  const merged = recording({ merged: true });
  assert.equal(isMergedPull({ repo: REPO, number: "7", run: merged.run }), true);
  assert.deepEqual(merged.asked, [["api", `repos/${REPO}/pulls/7`, "--jq", "{merged: .merged}"]]);
  for (const answer of [{ merged: false }, { merged: "true" }, {}, null]) assert.equal(isMergedPull({ repo: REPO, number: "7", run: recording(answer).run }), false, JSON.stringify(answer));
  assert.throws(() => isMergedPull({ repo: REPO, number: "7", run: refusingRun() }), /HTTP 502/);

  assert.equal(isArmedPull({ repo: REPO, number: "7", run: recording({ merged: false, autoMergeRequest: null, mergeQueueEntry: { state: "QUEUED" } }).run }), true, "a pull request in the merge queue is armed (#1729)");
  assert.equal(isArmedPull({ repo: REPO, number: "7", run: recording({ merged: false, autoMergeRequest: null, mergeQueueEntry: null }).run }), false);
  assert.throws(() => isArmedPull({ repo: REPO, number: "7", run: refusingRun() }), /HTTP 502/);
});

test("a candidate's facts are five reads in order: labels, author, body, head, and the head's check-run count; each text is trimmed", () => {
  const answers: Record<string, string> = { labels: JSON.stringify(["ready", "session:a"]), author: "worker-1\n", body: "Closes #5\n", headRefOid: "11aa53a\n" };
  const { run, asked } = recording((arguments_: string[]) => (arguments_[0] === "api" ? "9\n" : answers[arguments_[arguments_.indexOf("--json") + 1]!]));
  assert.deepEqual(readSweepFacts({ repo: REPO, number: "3460", run }), { labels: ["ready", "session:a"], author: "worker-1", prBody: "Closes #5", head: "11aa53a", checkRunCount: 9 });
  assert.deepEqual(asked, [
    ["pr", "view", "3460", "--repo", REPO, "--json", "labels", "-q", "[.labels[].name]"],
    ["pr", "view", "3460", "--repo", REPO, "--json", "author", "-q", ".author.login"],
    ["pr", "view", "3460", "--repo", REPO, "--json", "body", "-q", ".body"],
    ["pr", "view", "3460", "--repo", REPO, "--json", "headRefOid", "-q", ".headRefOid"],
    ["api", `repos/${REPO}/commits/11aa53a/check-runs`, "--jq", ".total_count"],
  ]);
});

test("a candidate that cannot be read whole THROWS, whichever of the five reads was refused", () => {
  for (const refused of ["labels", "author", "body", "headRefOid", "check-runs"]) {
    const run = (arguments_: string[]): string => {
      if (arguments_.join(" ").includes(refused)) throw new Error(`HTTP 502 on ${refused}`);
      return arguments_[0] === "api" ? "1" : (arguments_.includes("labels") ? "[]" : "x");
    };
    assert.throws(() => readSweepFacts({ repo: REPO, number: "3460", run }), new RegExp(`HTTP 502 on ${refused}`), refused);
  }
});

test("#1573: whether the head is in a fork is true, false or null, and only a boolean is a reading", () => {
  const view = recording({ isCrossRepository: false });
  assert.equal(isCrossRepositoryPull({ repo: REPO, number: "7", run: view.run }), false);
  assert.deepEqual(view.asked, [["pr", "view", "7", "--repo", REPO, "--json", "isCrossRepository"]]);
  assert.equal(isCrossRepositoryPull({ repo: REPO, number: "7", run: recording({ isCrossRepository: true }).run }), true);
  assert.equal(isCrossRepositoryPull({ repo: REPO, number: "7", run: recording({}).run }), null, "an answer with no field is unread, which a caller treats as a fork");
  assert.equal(isCrossRepositoryPull({ repo: REPO, number: "7", run: refusingRun() }), null, "a refused read is unread");
});

test("#1573: the outside home's list is `pr list` of the open pull requests with the policy fields, at most the limit", () => {
  const list = recording([{ number: 1 }]);
  assert.deepEqual(readOutsideArmListed({ repo: REPO, limit: 100, run: list.run }), [{ number: 1 }]);
  assert.deepEqual(list.asked, [["pr", "list", "--repo", REPO, "--state", "open", "--limit", "100", "--json", "number,state,isDraft,baseRefName,isCrossRepository,reviewDecision,labels"]]);
  assert.throws(() => readOutsideArmListed({ repo: REPO, limit: 100, run: refusingRun() }), /HTTP 502/);
});
