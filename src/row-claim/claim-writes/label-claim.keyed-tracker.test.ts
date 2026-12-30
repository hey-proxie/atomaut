/** Tests of `label-claim.ts`. */
import assert from "node:assert/strict";
import { afterEach,test } from "node:test";

import { PROJECT_OWNER } from "../../board-snapshot/board-project.ts";
import { CLAIM_RECORD_MARKER } from "../../claims/claim-labels.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { forgetActivation } from "../../plugins/active.ts";
import type { MoveRecord } from "../../row-claim.types.ts";
import { CLAIM_DEPS, fakeGithub, noGh,ROW, SECOND_BOARD, SECOND_REPO, SESSION, TRACKER } from "../two-tracker-fake.ts";
import { claimRow, dispatchRow } from "./label-claim.ts";

afterEach(() => forgetActivation());

test("`claim` in a keyed tracker labels THAT tracker's issue, comments there and moves ITS card -- and the first tracker's issue 575 is untouched", () => {
  const gh = fakeGithub();
  const result = claimRow(ROW, SESSION, { tracker: TRACKER, ...CLAIM_DEPS, branch: "agent/x-agent-org-575", worktree: "../wt-agent-org-575" });
  assert.deepEqual(result, { claimed: true, statusMoved: true });

  const held = gh.second().labels;
  for (const label of ["in-progress", `session:${SESSION}`, "started"]) assert.ok(held.includes(label), `the tracker's row carries ${label}: ${held.join(", ")}`);
  assert.ok(!held.includes("ready"), "and no longer `ready`");
  assert.deepEqual(gh.first().labels, ["ready"], "the first tracker's issue of the same number is exactly what it was");
  assert.deepEqual(gh.first().comments, []);

  assert.deepEqual(gh.writes.filter((call) => call.repo !== SECOND_REPO), [], "no write of any kind named the first tracker's repository");
  assert.deepEqual(gh.writes.filter((call) => call.op === "setRowLabels"), [{ op: "setRowLabels", repo: SECOND_REPO }], "the labels are ONE set, on the tracker's issue");
  assert.deepEqual(gh.world.labelsCreated, ["in-progress", `session:${SESSION}`, "started", "was-ready"],
    "the claim creates the labels the tracker's repository does not have yet, so no vocabulary declaration is needed for them");
  const comments = gh.second().comments;
  assert.equal(comments.length, 1);
  assert.match(comments[0], new RegExp(RegExp.escape(CLAIM_RECORD_MARKER)));
  assert.match(comments[0], /agent\/x-agent-org-575/);

  assert.deepEqual(gh.moves, [{ owner: PROJECT_OWNER, projectNumber: SECOND_BOARD, url: `https://github.com/${SECOND_REPO}/issues/${ROW}`, status: "In progress" }],
    "ONE Status move, on the tracker's board, for the tracker's issue");
});

test("every read the keyed claim makes about the ROW goes to the tracker's repository too", () => {
  const gh = fakeGithub();
  claimRow(ROW, SESSION, { tracker: TRACKER, ...CLAIM_DEPS });
  const rowCalls = [...gh.reads, ...gh.writes];
  assert.ok(rowCalls.length >= 6, `the claim read the row's labels, body and edge and wrote its labels: ${rowCalls.length} calls`);
  assert.deepEqual([...new Set(rowCalls.map((call) => call.repo))], [SECOND_REPO]);
});

test("CONTROL: the same claim with NO tracker is the first tracker's -- its issue is labelled, the tracker's is not, and the Status move names no tracker", () => {
  const gh = fakeGithub();
  const moves: object[] = [];
  const result = claimRow(ROW, "worker-575", { ...CLAIM_DEPS, moveStatus: (_n: number, status: string, options: object = {}) => { moves.push({ status, opts: options }); return { moved: true as const }; } });
  assert.equal(result.claimed, true);
  assert.ok(gh.first().labels.includes("in-progress") && gh.first().labels.includes("session:worker-575"));
  assert.deepEqual(gh.second().labels, ["ready"], "the other tracker's same-numbered issue is untouched");
  assert.equal(moves.length, 1);
  assert.equal("tracker" in ((moves[0] as MoveRecord).opts), false, "a first-tracker claim asks moveStatus exactly what it always asked");
});

test("a keyed tracker whose row cannot be read is NOT read as the first tracker's: the claim throws naming the repository and writes nothing", () => {
  const gh = fakeGithub();
  gh.forget(`${SECOND_REPO}#${ROW}`);
  assert.throws(() => claimRow(ROW, SESSION, { tracker: TRACKER, ...CLAIM_DEPS }), new RegExp(`could not read issue #${ROW} from ${SECOND_REPO}`));
  assert.deepEqual(gh.writes, [], "nothing was written anywhere");
  assert.deepEqual(gh.first().labels, ["ready"], "least of all to the first tracker's row of that number");
});

test("a keyed tracker's row already held by another session is refused, from THAT tracker's labels", () => {
  const gh = fakeGithub({ first: ["ready"], second: ["in-progress", "started", "session:worker-agent-org-9"] });
  const result = claimRow(ROW, SESSION, { tracker: TRACKER, ...CLAIM_DEPS });
  assert.equal(result.claimed, false);
  assert.deepEqual(gh.writes, [], "refused before any write");
});

test("`dispatch` in a keyed tracker writes `in-progress` and `session:` on THAT tracker's issue and not `started`; the first tracker's issue is untouched", () => {
  const gh = fakeGithub();
  const result = dispatchRow(ROW, SESSION, { run: noGh as never, tracker: TRACKER, moveStatus: () => ({ moved: true as const }) });
  assert.equal(result.claimed, true);
  assert.deepEqual([...gh.second().labels].toSorted(compareCodeUnits), ["in-progress", `session:${SESSION}`, "was-ready"].toSorted(compareCodeUnits), "dispatched, not started");
  assert.deepEqual(gh.first().labels, ["ready"]);
  assert.deepEqual(gh.writes.filter((call) => call.repo !== SECOND_REPO), [], "no write named the first tracker's repository");
});
