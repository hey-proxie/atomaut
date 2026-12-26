// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
/**
 * This module spawns nothing, so the acceptance job, which has no token, can run it; branch-inventory-report.ts spawns git and gh and needs one.
 * A file that really spawns must not carry the no-token line.
 * Closing strips every row's session label, so an unlabeled event must never read as having no owner.
 * The owner's source is returned beside it, because a label is a record somebody wrote and a branch prefix is only an inference from a naming habit.
 * Groups rank by the best evidence in them before size, so a retired role's large group cannot outrank an owner who can answer.
 * The table reports the second sweep's counts, so its body and its drift line describe the same moment.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { rowNumberFromBranch, sessionFromLabels, sessionFromTimeline, ownerOfBranch, branchFacts,
  reconcile, groupByOwner, renderInventory } from "../worktree/branch-inventory.ts";
import { branchesWithTips, inventory } from "../worktree/branch-inventory-report.ts";
import { forgetActivation, substituteCodeHost } from "../plugins/active.ts";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";
import { fakeRow } from "../plugins/fakes/code-host-rows.ts";
import type { SeededRow } from "./branch-inventory.types.ts";

afterEach(() => forgetActivation());

const tip = { sha: "abc1234", at: "2026-09-09T08:35:00Z" };

test("#623: the row number is the TRAILING number, and a name without one says so", () => {
  assert.equal(rowNumberFromBranch("agent/ci-merge-queue-156"), 156);
  assert.equal(rowNumberFromBranch("agent/adr-0015-floor-1237"), 1237);
  assert.equal(rowNumberFromBranch("agent/backlog-banner-93"), 93);
  assert.equal(rowNumberFromBranch("agent/achievement-world-moved"), null);
  assert.equal(rowNumberFromBranch("lead/ci-gate-job"), null,
    "39 of the 93 carry no row number at all -- that is a fact about the branch, not a parse failure");
});

test("#623: a CLOSED row's owner is recovered from the claim history, because closing strips the label", () => {
  const timeline = [
    { event: "labeled", label: { name: "backlog" } },
    { event: "labeled", label: { name: "ready" } },
    { event: "labeled", label: { name: "in-progress" } },
    { event: "labeled", label: { name: "session:worker-audit" } },
    { event: "unlabeled", label: { name: "ready" } },
    { event: "unlabeled", label: { name: "in-progress" } },
    { event: "unlabeled", label: { name: "session:worker-audit" } },
  ];
  assert.equal(sessionFromLabels(["backlog"]), null, "the live labels cannot answer, which is the premise");
  assert.equal(sessionFromTimeline(timeline), "worker-audit");
});

test("#623: an `unlabeled` event is NOT a disowning, and the LAST claim wins", () => {
  const handedOver = [
    { event: "labeled", label: { name: "session:worker-judge" } },
    { event: "unlabeled", label: { name: "session:worker-judge" } },
    { event: "labeled", label: { name: "session:worker-capture" } },
    { event: "unlabeled", label: { name: "session:worker-capture" } },
  ];
  assert.equal(sessionFromTimeline(handedOver), "worker-capture");
  assert.equal(sessionFromTimeline([{ event: "labeled", label: { name: "ready" } }]), null,
    "a timeline with no session claim at all is null -- absent, never the empty string");
  assert.equal(sessionFromTimeline([]), null);
});

test("#623: the owner's SOURCE is returned beside it, and the precedence is live > history > prefix", () => {
  const claim = [{ event: "labeled", label: { name: "session:worker-judge" } }];
  assert.deepEqual(ownerOfBranch({ branch: "agent/x-1", row: { number: 1, state: "OPEN",
    labels: ["session:worker-capture"] }, timeline: claim }),
  { owner: "worker-capture", source: "row-label" },
  "a LIVE label outranks the history -- the row may have changed hands since");
  assert.deepEqual(ownerOfBranch({ branch: "agent/x-1", row: { number: 1, state: "CLOSED", labels: ["backlog"] },
    timeline: claim }), { owner: "worker-judge", source: "claim-history" });
  assert.deepEqual(ownerOfBranch({ branch: "lead/ci-gate-job", row: null }),
    { owner: "lead (retired role)", source: "retired-role" },
    "a retired role is reported AS retired: it says which role pushed it and names nobody who can answer");
  assert.deepEqual(ownerOfBranch({ branch: "agent/achievement-world-moved", row: null }),
    { owner: null, source: "unknown" });
});

/**
 * The row state of `branch` at the test tip, given the row it names (or none).
 * @param branch the branch's name
 * @param row the row the branch names, or null when none does
 */
const rowStateOf = (branch: string, row: SeededRow | null) => branchFacts({ branch, ahead: 3, lastCommit: tip, row }).rowState;

test("#623: rowState separates the three cases a reader would otherwise conflate", () => {
  assert.equal(rowStateOf("agent/x-42", { number: 42, state: "OPEN", labels: [] }), "#42 OPEN");
  assert.equal(rowStateOf("agent/x-42", { number: 42, state: "CLOSED", labels: [] }), "#42 CLOSED");
  assert.equal(rowStateOf("agent/x-42", null), "#42 does not exist",
    "a number that names no row is a fact about the branch, not a failure of the sweep");
  assert.equal(rowStateOf("agent/no-number", null), "no row number in the name");
});

test("#623: a trailing number that names a PULL REQUEST is not read as a row", () => {
  const pr = { number: 137, state: "CLOSED", labels: [], isPullRequest: true };
  const facts = branchFacts({ branch: "archive/gate-ages-rebased-137", ahead: 2, lastCommit: tip, row: pr });
  assert.equal(facts.rowState, "#137 is a PULL REQUEST, not a row");
  assert.equal(facts.source, "retired-role",
    "and a PR's labels are not a row claim -- the owner falls through to the prefix, not to the PR");

  assert.equal(branchFacts({ branch: "archive/gate-ages-rebased-137", ahead: 2, lastCommit: tip,
    row: { ...pr, isPullRequest: false } }).rowState, "#137 CLOSED");
});

test("#623: UNKNOWN is never omitted and sorts LAST", () => {
  const facts = [
    branchFacts({ branch: "agent/a", ahead: 1, lastCommit: tip, row: null }),
    branchFacts({ branch: "agent/b-2", ahead: 9, lastCommit: tip, row: { number: 2, state: "OPEN", labels: ["session:worker-capture"] } }),
    branchFacts({ branch: "lead/c", ahead: 2, lastCommit: tip, row: null }),
  ];
  const groups = groupByOwner(facts);
  assert.equal(groups.length, 3);
  assert.match(groups.at(-1)![0], /^UNKNOWN/, "unknown last, so it is not buried mid-table");
  assert.equal(groups[0][0], "worker-capture",
    "an owner who can ANSWER comes first, whatever the group sizes are");
  assert.deepEqual(groups.map(([, rows]) => rows.length).reduce((a, b) => a + b, 0), facts.length,
    "every branch reaches exactly one group -- a branch dropped by the grouping is one nobody answers for");

  const owned = groupByOwner([facts[1]]);
  assert.equal(owned.length, 1);
  assert.doesNotMatch(owned[0][0], /^UNKNOWN/);
});

test("#623: a RETIRED role ranks below every owner who can answer, however many branches it has", () => {
  const tipAt = { sha: "a", at: "2026-09-01T00:00:00Z" };
  const live = branchFacts({ branch: "agent/x-1", ahead: 1, lastCommit: tipAt,
    row: { number: 1, state: "OPEN", labels: ["session:worker-judge"] } });
  const retired = ["lead/a", "lead/b", "lead/c"].map((branch) =>
    branchFacts({ branch, ahead: 5, lastCommit: tipAt, row: null }));
  const unknown = branchFacts({ branch: "agent/no-row", ahead: 9, lastCommit: tipAt, row: null });

  const order = groupByOwner([...retired, unknown, live]).map(([owner]) => owner);
  assert.deepEqual(order, ["worker-judge", "lead (retired role)",
    "UNKNOWN -- nobody is recorded as owning this"],
  "live owner, then retired role, then unknown -- and the retired group is the BIGGEST of the three, "
  + "so this fails under the ordering that shipped");
});

test("#623: the reconciliation is a returned value, not a sentence somebody checks", () => {
  const buckets = { merged: 109, unmerged: 93 };
  const start = { candidates: 204, noOpenPR: buckets.merged + buckets.unmerged, ...buckets };
  assert.equal(reconcile(start, start).startBalanced, true);
  assert.equal(reconcile({ ...start, merged: start.merged + 1 }, start).startBalanced, false,
    "one bucket moved and the total did not -- the arithmetic must refuse it, which is the direction "
    + "that catches a bucket silently dropping a member");
  assert.deepEqual(reconcile(start, start).drift, { candidates: 0, noOpenPR: 0, merged: 0, unmerged: 0 });

  const later = { candidates: 206, noOpenPR: 203, merged: 111, unmerged: 92 };
  const reconciliation = reconcile(start, later);
  assert.equal(reconciliation.endBalanced, true);
  assert.deepEqual(reconciliation.drift, { candidates: 2, noOpenPR: 1, merged: 2, unmerged: -1 },
    "branches land and are created during a sweep; what must not happen is a total that moved quietly");

  assert.equal(reconcile(start, { candidates: 206, noOpenPR: 203, merged: 111, unmerged: 90 }).endBalanced,
    false, "111 + 90 is not 203, and an unbalanced end must say so rather than print a tidy table");
});

test("#623: the rendered table carries all four facts AND the owner's source", () => {
  const out = renderInventory([branchFacts({ branch: "agent/ci-merge-queue-156", ahead: 11,
    lastCommit: { sha: "deadbee", at: "2026-09-02T10:00:00Z" },
    row: { number: 156, state: "CLOSED", labels: ["backlog"] },
    timeline: [{ event: "labeled", label: { name: "session:worker-audit" } }] })]);
  for (const fact of ["agent/ci-merge-queue-156", "11", "deadbee", "2026-09-02T10:00:00Z", "#156 CLOSED",
    "claim-history", "worker-audit"]) {
    assert.ok(out.includes(fact), `the table must carry ${fact} -- a list missing one of the four facts `
      + "sends its reader back to the API for the branch they were meant to decide about");
  }
});

/** The sweeps the current drift run has made, counted by the branch-list reads. */
const sweepCount = { sweeps: 0 };
const forEachRefCalls = () => sweepCount.sweeps;
/**
 * A run whose branch list GROWS between the two sweeps: one branch lands mid-inventory, after the first reads.
 * @param firstCallsBeforeDrift how many branch reads see the list before the new branch lands
 */
const runWithDriftAfter = (firstCallsBeforeDrift: number) => {
  sweepCount.sweeps = 0;
  let branchListReads = 0;
  codeHost();
  return (_command: string, commandArguments: string[]): string => {
    if (commandArguments[0] === "for-each-ref") {
      branchListReads += 1;
      return sweptBranchList(branchListReads, firstCallsBeforeDrift);
    }
    if (commandArguments[0] === "rev-list") return "3";
    return "";
  };
};

const sweptBranchList = (read: number, firstCallsBeforeDrift: number): string => {
  sweepCount.sweeps += 1;
  const rows = ["agent/a\taaaaaaa\t2026-09-13T00:00:00Z"];
  if (read > firstCallsBeforeDrift) rows.push("agent/b\tbbbbbbb\t2026-09-13T00:01:00Z");
  return rows.join("\n");
};

/** The fake code host (installed as the active one) the report reads the pull requests, rows and timelines of: nothing is open until a test seeds it. */
function codeHost() {
  const host = createFakeCodeHost();
  substituteCodeHost(host);
  return host.rowsWorld;
}

test("#1278: a branch that lands BETWEEN the two sweeps is reported as drift", () => {
  const { reconciliation, counts } = inventory({ run: runWithDriftAfter(1) as never });
  assert.notDeepEqual(reconciliation.drift, { candidates: 0, noOpenPR: 0, merged: 0, unmerged: 0 },
    "the second sweep saw one more branch, and a single-read report cannot say so");
  assert.equal(reconciliation.drift.candidates, 1);
  assert.equal(reconciliation.drift.unmerged, 1);
  assert.equal(forEachRefCalls(), 3,
    "`countsNow` at the start, the facts sweep, `countsNow` at the end -- three branch reads");
  assert.equal(counts.candidates, 2,
    "the second sweep saw 2 branches and the first saw 1 -- the table reports the second");
});

test("#1278 POSITIVE CONTROL: identical reads report NO drift -- it must stay sayable when true", () => {
  const { reconciliation } = inventory({ run: runWithDriftAfter(99) as never });
  assert.deepEqual(reconciliation.drift, { candidates: 0, noOpenPR: 0, merged: 0, unmerged: 0 });
  assert.equal(reconciliation.endBalanced, true);
});

test("#1278: ownerOfBranch tolerates `row: undefined` rather than throwing", () => {
  assert.deepEqual(ownerOfBranch({ branch: "agent/x", row: undefined }),
    { owner: null, source: "unknown" });
});

/** A `run` that records every call, answering one unmerged branch for the ref read. */
const recordingRun = () => {
  codeHost();
  const calls: string[][] = [];
  const run = (command: string, arguments_: string[]): string => {
    calls.push([command, ...arguments_]);
    if (arguments_[0] === "for-each-ref") return "agent/a\taaaaaaa\t2026-09-13T00:00:00Z";
    if (arguments_[0] === "rev-list") return "3";
    return "";
  };
  return { calls, run };
};

test("#1282: branchesWithTips fetches with --prune from origin BEFORE it reads refs/remotes/origin", () => {
  const { calls, run } = recordingRun();
  const branches = branchesWithTips({ run: run as never });
  assert.deepEqual(calls.map((c) => c.slice(0, 2)), [["git", "fetch"], ["git", "for-each-ref"]],
    "one fetch, then the read, in that order: a fetch after the read prunes nothing this read counted");
  assert.deepEqual(calls[0], ["git", "fetch", "--prune", "origin"]);
  assert.deepEqual(branches.map((b) => b.branch), ["agent/a"]);
});

test("#1282: in a whole inventory, EVERY branch read is immediately preceded by a pruning fetch", () => {
  const { calls, run } = recordingRun();
  inventory({ run: run as never });
  const reads = calls.flatMap((c, i) => (c[1] === "for-each-ref" ? [i] : []));
  assert.equal(reads.length, 3);
  for (const i of reads) {
    assert.deepEqual(calls[i - 1], ["git", "fetch", "--prune", "origin"], `the branch read at call ${i}`);
  }
});

/**
 * The git runner for a branch list of five, one of them with an open pull request.
 * @param _command the git command, which this runner ignores
 * @param commandArguments the arguments of the git call
 */
const pullRequestAndClaimRun = (_command: string, commandArguments: string[]): string => {
  if (commandArguments[0] === "for-each-ref") return ["agent/closed-7", "agent/live-8", "agent/has-pr-20", "agent/gone-9", "agent/no-number"].map((branch) => `${branch}\tabc1234\t2026-09-05T00:00:00Z`).join("\n");
  return commandArguments[0] === "rev-list" ? "2" : "";
};

/**
 * The git runner for a branch list of two, whose closed row's history cannot be read.
 * @param _command the git command, which this runner ignores
 * @param commandArguments the arguments of the git call
 */
const unreadableHistoryRun = (_command: string, commandArguments: string[]): string => {
  if (commandArguments[0] === "for-each-ref") return ["agent/closed-7", "agent/live-8"].map((branch) => `${branch}\tabc1234\t2026-09-05T00:00:00Z`).join("\n");
  return commandArguments[0] === "rev-list" ? "2" : "";
};

test("the inventory leaves out a branch with an open pull request, and names the owner of a closed row from its claim history", () => {
  const world = codeHost();
  world.rows.set(7, fakeRow(world, 7, { state: "CLOSED", labels: ["backlog"] }));
  world.rows.set(8, fakeRow(world, 8, { labels: ["in-progress", "session:worker-judge"] }));
  world.gate.events.set(7, [{ event: "labeled", label: "backlog", actor: null, at: "2026-09-01T00:00:00Z" }, { event: "labeled", label: "session:worker-audit", actor: null, at: "2026-09-02T00:00:00Z" }, { event: "unlabeled", label: "session:worker-audit", actor: null, at: "2026-09-03T00:00:00Z" }]);
  world.pulls.set(20, { number: 20, body: "", headRefName: "agent/has-pr-20", labels: [], isDraft: false, armed: false, merged: false, mergedAt: null, createdAt: "2026-09-04T00:00:00Z", comments: [] });
  const { facts, counts } = inventory({ run: pullRequestAndClaimRun });
  assert.equal(counts.candidates, 5);
  assert.equal(counts.noOpenPR, 4, "the branch with an open pull request is not a candidate");
  assert.deepEqual(facts.map((f) => [f.branch, f.rowState, f.owner, f.source]), [
    ["agent/closed-7", "#7 CLOSED", "worker-audit", "claim-history"],
    ["agent/live-8", "#8 OPEN", "worker-judge", "row-label"],
    ["agent/gone-9", "#9 does not exist", null, "unknown"],
    ["agent/no-number", "no row number in the name", null, "unknown"],
  ]);
  assert.deepEqual(world.calls.filter((call) => call.startsWith("rowTimelineEventsOf")).map((call) => call.split("#", 2)[1]), ["7"], "the history is read for the one row whose live labels name no session");
});

test("the history of a row is read only for a row whose live labels name no session, and a history that cannot be read leaves the owner unknown", () => {
  const world = codeHost();
  world.rows.set(7, fakeRow(world, 7, { state: "CLOSED", labels: ["backlog"] }));
  world.rows.set(8, fakeRow(world, 8, { labels: ["session:worker-judge"] }));
  world.gate.events.set(7, new Error("HTTP 502"));
  const { facts } = inventory({ run: unreadableHistoryRun });
  assert.deepEqual(facts.map((f) => [f.branch, f.owner, f.source]), [["agent/closed-7", null, "unknown"], ["agent/live-8", "worker-judge", "row-label"]]);
  assert.ok(world.calls.every((call) => !call.startsWith("rowTimelineEventsOf") || call.includes("#7")), "the live row's history is never asked for");
});
