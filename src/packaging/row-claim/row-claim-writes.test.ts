/**
 * The four label creates may go out in one batch, because each one create-or-updates a label to the same colour and description, so none depends on another and each is idempotent.
 */
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { present } from "../../lib/present.ts";
import { activeCodeHost, forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import type { CodeHostRows } from "../../plugins/contracts/code-host-rows.types.ts";
import { moveProjectStatus } from "../../row-claim/claim-writes/claim-project-status.ts";
import { claimRow } from "../../row-claim/claim-writes/label-claim.ts";
import { claimWithWorktree } from "../../row-claim/claim-writes/worktree-claim.ts";
import { KEYED,KEYED_FOUR, KEYED_REPO, KEYED_SESSION, keyedClaim, noGh, PRIMARY_REPO, twoRepos } from "./row-claim-writes.test.support.ts";
import type { FailingPostClaim } from "./row-claim-writes.test.types.ts";
import type { StatusReasonOutcome,ThrownOrReturned, UnknownAct } from "./row-claim-writes.types.ts";

afterEach(() => forgetActivation());

function thrownOrReturned(act: UnknownAct): ThrownOrReturned {
  try { return { direct: act() }; } catch (error) { return { thrown: error as Error }; }
}

function claimThenClearPostFailure({ fake, issueNumber, mySession, deps }: FailingPostClaim) {
  try {
    return claimRow(issueNumber, mySession, { ...deps, drained: [], instance: { spare: false, rows: [] }, persistent: false, run: noGh } as never);
  } finally {
    fake.world.failures.delete("postRowComment");
  }
}

/** The two repositories, with a code host that answers a batch and notes the label each of its calls names. */
function batchingRepos() {
  const fake = twoRepos();
  const batches: string[][] = [];
  const runTogether = ({ calls }: Parameters<CodeHostRows["runTogether"]>[0]) => {
    fake.calls.push({ op: "runTogether", request: {} });
    batches.push(calls.map((call) => call.args[2]));
    return calls.map(() => ({ stdout: "" }));
  };
  const host = activeCodeHost();
  substituteCodeHost({ ...host, rows: { ...present(host.rows, "the rows of the fake code host"), runTogether } });
  return { ...fake, batches };
}

const moveStatus = () => ({ moved: true as const });

test("THE WIRING: the real batch is the default only when `run` is the real `gh`, and the creates take it from there", () => {
  const real = batchingRepos();
  assert.equal(keyedClaim({ run: undefined, batch: () => [], moveStatus }).claimed, true);
  assert.deepEqual(real.batches, [KEYED_FOUR], "`applyClaimLabels` hands the batch to the creates");
  const operations = real.calls.map((call) => call.op);
  assert.equal(operations.filter((op) => op === "ensureLabelIn").length, 0);
  assert.equal(operations.slice(operations.lastIndexOf("runTogether"), operations.indexOf("setRowLabels")).includes("readRestRow"), true, "and they are still made BEFORE the fresh label read");
  const standIn = batchingRepos();
  assert.equal(keyedClaim({ moveStatus }).claimed, true);
  assert.deepEqual(standIn.batches, [], "a stand-in `run` is never handed the real batch");
  assert.equal(standIn.calls.filter((call) => call.op === "ensureLabelIn").length, KEYED_FOUR.length);
});

test("a11ign/a11ign#4737: a keyed claim writes `a11ign/agent-org` and NOT `a11ign/a11ign` -- the code host is asked with the repository of every write", () => {
  const fake = twoRepos();
  const result = keyedClaim({ moveStatus: (n: number, status: string, options?: object) => moveProjectStatus(n, status, { ...options, log: () => {} }) });
  assert.equal(result.claimed, true);
  const writes = fake.writes();
  assert.ok(writes.length >= 6, `the creates, the label set, the claim record and the card move are all writes: ${writes.length + fake.moves.length}`);
  for (const write of writes) assert.equal(write.request.repo, KEYED_REPO, `write ${write.op}`);
  assert.deepEqual(writes.filter((call) => call.request.repo === PRIMARY_REPO), [], "no write named the first tracker's repository");
  assert.deepEqual(fake.world.labelsCreated, KEYED_FOUR, "the four lifecycle labels are created in the keyed repository");
  const readsOfPrimary = fake.calls.filter((call) => call.request?.repo === PRIMARY_REPO && !["openPullsWithFilesOf", "openPullReviewsOf"].includes(call.op));
  assert.deepEqual(readsOfPrimary.map((call) => call.op), [],
    "nor was its row read: the one call that names it is B4's read of the open pull requests of every declared CODE repository, which is not a row's");
});

test("a11ign/a11ign#4737: a DECLARED board moves THAT board's card (its own owner and number); a tracker with NONE claims with labels alone and says so", () => {
  const declared = twoRepos();
  keyedClaim({});
  assert.deepEqual(declared.moves.map((move) => [move.owner, move.projectNumber]), [["a11ign", 9]], "the declared board's number, not the first tracker's");

  const none = twoRepos();
  const said: string[] = [];
  const result = claimRow(481, KEYED_SESSION, { tracker: { key: "agent-org", repo: KEYED_REPO } as never, run: noGh as never, drained: [], instance: { spare: false, rows: [] },
    persistent: false, moveStatus: (n: number, status: string, options?: object) => moveProjectStatus(n, status, { ...options, log: (line: string) => { said.push(line); } }) } as never);
  assert.equal(result.claimed, true, "the labels are the claim");
  assert.deepEqual(none.moves, [], "no board of any kind is touched, the first tracker's included");
  assert.match((result as StatusReasonOutcome).statusReason, /^no board declared for tracker `agent-org`/);
  assert.ok(none.keyed().labels.includes("in-progress"));
  assert.deepEqual(none.primary().labels, ["ready"]);
});

const missing = (status: number) => Object.assign(new Error(`Command failed: git (exit ${status})`), { status, stdout: "", stderr: "" });

test("a11ign/a11ign#4737: a half-finished keyed claim (labels written, then the worktree or record failed) is ROLLED BACK in the same call, and says so", () => {
  const fake = twoRepos();
  const git: string[][] = [];
  const failingClaim = ((issueNumber: number, mySession: string, dependencies: object) => {
    fake.world.failures.set("postRowComment", new Error("HTTP 502 posting the claim record"));
    return claimThenClearPostFailure({ fake, issueNumber, mySession, deps: dependencies });
  }) as never;
  const run = (command: string, arguments_: string[]) => {
    if (command !== "git") return noGh(command);
    git.push(arguments_);
    if (arguments_.includes("rev-parse")) throw missing(1);
    if (arguments_.includes("ls-remote") && arguments_.includes("--exit-code")) throw missing(2);
    return "";
  };
  const { thrown, direct } = thrownOrReturned(() => claimWithWorktree(481, KEYED_SESSION, { branch: "agent/x-agent-org-481", worktree: "../wt-agent-org-481", run: run as never, claim: failingClaim,
    stamp: () => {}, exists: () => false, claimDeps: { tracker: KEYED, moveStatus }, clone: "/clones/agent-org" }));
  assert.ok(thrown, `the original failure is still raised: ${JSON.stringify(direct)} ${JSON.stringify(git)}`);
  assert.match(thrown.message, /HTTP 502 posting the claim record/);
  assert.match(thrown.message, /UNDONE IN THE SAME CALL/);
  assert.deepEqual(fake.keyed().labels, ["ready"], "the keyed row is `ready` again: the labels were written and then taken back");
  assert.deepEqual(fake.primary().labels, ["ready"]);
  assert.ok(git.some((arguments_) => arguments_.includes("worktree") && arguments_.includes("remove")), "and the tree this call made is removed");
  assert.ok(git.every((arguments_) => arguments_[0] === "-C" && arguments_[1] === "/clones/agent-org"), "every git call of the keyed claim names the keyed clone");
});
