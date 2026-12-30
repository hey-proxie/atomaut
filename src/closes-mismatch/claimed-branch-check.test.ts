/** Tests of `claimed-branch-check.ts`. */
import assert from "node:assert/strict";
import { afterEach,test } from "node:test";

import type { ClosesDeclaration } from "../acceptance-commands/command-classes-and-declarations.ts";
import { AT, BRANCH, claim, claimedWorld, comment, head, NONE, OTHER, OTHER_BRANCH, OTHER_ROWS, row, ROWS } from "../closes-mismatch-check.test.support.ts";
import { lookupPrHead } from "../closes-mismatch-check/closes-mismatch-check-program.ts";
import { present } from "../lib/present.ts";
import { forgetActivation } from "../plugins/active.ts";
import { REPO } from "../project/project-identity.ts";
import { claimedBranchReport, claimedBranchStep,claimedBranchVerdict } from "./claimed-branch-check.ts";

const CLOSES: ClosesDeclaration = { kind: "closes", numbers: [4770] };

afterEach(() => forgetActivation());

test("#4770: `Closes: none` on a claimed row's own branch is REFUSED, naming the row and the split instruction", () => {
  const report = claimedBranchReport(NONE, head(BRANCH), { rows: ROWS });
  assert.equal(report.ok, false);
  const text = report.ok === false ? report.reasons.join("\n") : "";
  assert.match(text, /claimed branch of open row #4770/);
  assert.match(text, /declare `Closes #4770`/);
  assert.match(text, /file what remains .* as its own row/);
});

test("#4770: the same PR declaring `Closes #n` passes, and the direction has nothing to say", () => {
  const report = claimedBranchReport(CLOSES, head(BRANCH), { rows: ROWS });
  assert.deepEqual(report, { ok: true, note: null });
  assert.equal(claimedBranchVerdict(report), null);
});

test("#4770: a PR on a branch no row claimed passes with `Closes: none`, and says why", () => {
  const report = claimedBranchReport(NONE, head("dependabot/npm_and_yarn/left-pad-1.3.1"), { rows: ROWS });
  assert.equal(report.ok, true);
  const verdict = claimedBranchVerdict(report);
  assert.equal(verdict?.exit, 0);
  assert.match(verdict?.lines.join("\n") ?? "", /is no open row's claimed branch/);
});

test("#4770: the comparison is by REF -- a PR number equal to a row's number is not a match", () => {
  const report = claimedBranchReport(NONE, head("agent/an-unrelated-change-4770"), { rows: ROWS });
  assert.equal(report.ok, true);
});

test("#4770: the row named is the tracker's, in full form when the PR is in another repository", () => {
  const report = claimedBranchReport(NONE, head(BRANCH), { rows: ROWS, prRepo: "a11ign/agent-org" });
  const text = report.ok === false ? report.reasons.join("\n") : "";
  assert.match(text, new RegExp(`open row ${RegExp.escape(REPO)}#4770`));
  assert.match(text, new RegExp(`declare \`Closes ${RegExp.escape(REPO)}#4770\``));
});

test("#4770: a fork's branch is nobody's claim, even under a claimed name", () => {
  assert.equal(claimedBranchReport(NONE, head(BRANCH, { fork: true }), { rows: ROWS }).ok, true);
});

test("#4770: an unreadable head, an unreadable row list and a row whose record lies beyond the window are SKIPPED with the reason, never passed as clean", () => {
  const noHead = claimedBranchReport(NONE, null, { rows: ROWS });
  assert.equal(noHead.ok, null);
  assert.match(noHead.ok === null ? noHead.reason : "", /head branch/);
  const noRows = claimedBranchReport(NONE, head(BRANCH), { rows: null });
  assert.equal(noRows.ok, null);
  assert.match(noRows.ok === null ? noRows.reason : "", /claim records/);
  const partial = claimedBranchReport(NONE, head(BRANCH), { rows: [row(4001, [comment("late")], { unreadable: true })] });
  assert.equal(partial.ok, null);
  assert.match(partial.ok === null ? partial.reason : "", /#4001 lies beyond the comments read/);
  const verdict = claimedBranchVerdict(partial);
  assert.equal(verdict?.exit, 0, "a skip does not refuse: the check's two other directions still run");
  assert.match(verdict?.lines.join("\n") ?? "", /skipped the claimed-branch comparison/);
});

test("#4770: a row that does name the branch is refused even when ANOTHER row's record is unreadable", () => {
  const report = claimedBranchReport(NONE, head(BRANCH), { rows: [row(4001, [], { unreadable: true }), ...ROWS] });
  assert.equal(report.ok, false, "a positive match decides; only the absence of one is unprovable");
});

test("#744: `Closes: none` on a branch a claim record of the OTHER tracker names is REFUSED, the row named in full and the split instruction given", () => {
  const report = claimedBranchReport(NONE, head(OTHER_BRANCH), { rows: { rows: [...ROWS, ...OTHER_ROWS], unreadTrackers: [] } });
  assert.equal(report.ok, false);
  const text = report.ok === false ? report.reasons.join("\n") : "";
  assert.ok(text.includes(`claimed branch of open row ${OTHER}#744`), text);
  assert.ok(text.includes(`declare \`Closes ${OTHER}#744\``), "a bare #744 would name an issue of the PR's own repository (#2995)");
  assert.match(text, /file what remains .* as its own row/);
});

test("#744: the same holds for a PR of that tracker's own repository, which still names the row in full", () => {
  const report = claimedBranchReport(NONE, head(OTHER_BRANCH), { rows: OTHER_ROWS, prRepo: OTHER });
  assert.ok(report.ok === false && report.reasons[1].includes(`declare \`Closes ${OTHER}#744\``));
});

test("#744: a branch no tracker's claim names passes `Closes: none -- <reason>`, with both trackers read", () => {
  const report = claimedBranchReport(NONE, head("agent/an-unrelated-change-9"), { rows: { rows: [...ROWS, ...OTHER_ROWS], unreadTrackers: [] } });
  assert.deepEqual(report, { ok: true, note: "agent/an-unrelated-change-9 is no open row's claimed branch" });
});

test("#744: an unreadable tracker is `could not tell`, named, and never `no claim`", () => {
  const report = claimedBranchReport(NONE, head("agent/an-unrelated-change-9"), { rows: { rows: ROWS, unreadTrackers: [OTHER] } });
  assert.equal(report.ok, null);
  assert.ok(report.ok === null && report.reason.includes(`could not read the open claimed rows of ${OTHER}`), JSON.stringify(report));
  const verdict = claimedBranchVerdict(report);
  assert.equal(verdict?.exit, 0, "a skip does not refuse: CI asks again, and a pull request that finishes no row is not stopped by a blip");
});

test("#744: a match in a readable tracker refuses even when another tracker could not be read", () => {
  const report = claimedBranchReport(NONE, head(BRANCH), { rows: { rows: ROWS, unreadTrackers: [OTHER] } });
  assert.equal(report.ok, false, "a positive match decides; only the absence of one is unprovable");
});

test("#4770 step: asks GitHub only for a `none` declaration", () => {
  let asked = 0;
  const reads = { head: () => { asked++; return head(BRANCH); }, rows: () => { asked++; return ROWS; } };
  assert.equal(claimedBranchStep(CLOSES, { prNumber: 9, prRepo: REPO }, reads), null);
  assert.equal(asked, 0, "a well-formed `Closes #n` costs nothing extra");
  const verdict = claimedBranchStep(NONE, { prNumber: 9, prRepo: REPO }, reads);
  assert.equal(verdict?.exit, 1);
  assert.equal(asked, 2);
  assert.match(verdict?.lines[0] ?? "", /REFUSED/);
});

test("#4770 step on the code host: `Closes: none` on a claimed row's own branch is refused, with the default reads of the step and no reader injected", () => {
  const { pull } = claimedWorld();
  pull(4801, BRANCH);
  const verdict = claimedBranchStep(NONE, { prNumber: 4801, prRepo: REPO });
  assert.equal(verdict?.exit, 1);
  assert.match(verdict?.lines.join("\n") ?? "", /claimed branch of open row #4770/);
});

test("#4770 step on the code host: a claim record beyond the comments read is `could not tell`, named, and never `no claim`", () => {
  const { pull, world } = claimedWorld();
  pull(4801, "agent/an-unrelated-change-9");
  present(world.rows.get(4770), "the row with number 4770").comments = [{ id: 1, body: claim(BRANCH).body, createdAt: AT, author: "a11ign-ai-workers" },
    ...Array.from({ length: 150 }, (_, i) => ({ id: 1000 + i, body: `noise ${i}`, createdAt: AT, author: "someone" }))];
  const verdict = claimedBranchStep(NONE, { prNumber: 4801, prRepo: REPO });
  assert.equal(verdict?.exit, 0);
  assert.match(verdict?.lines.join("\n") ?? "", /the claim record of #4770 lies beyond the comments read/);
});

test("#4770 step on the code host: claimed rows the host could not read are `could not tell`, not `no claim`; a head it could not read is no verdict at all", () => {
  const { pull, world } = claimedWorld();
  pull(4801, BRANCH);
  world.failures.set("claimedRowsWithComments", new Error("HTTP 502"));
  const verdict = claimedBranchStep(NONE, { prNumber: 4801, prRepo: REPO });
  assert.equal(verdict?.exit, 0);
  assert.match(verdict?.lines.join("\n") ?? "", /skipped the claimed-branch comparison -- could not read the open claimed rows of /);
  world.failures.delete("claimedRowsWithComments");
  world.failures.set("headBranchAndForkOf", new Error("HTTP 502"));
  assert.equal(lookupPrHead(4801, REPO), null, "a failed head read is null, never a branch");
});
