/** Tests of `take-hold.ts`. */
import assert from "node:assert/strict";
import test, { afterEach } from "node:test";

import { capturingStderr } from "../messaging/converse/capturing-stderr.ts";
import { forgetActivation, substituteCodeHost } from "../plugins/active.ts";
import type { RowsPullwork } from "../plugins/contracts/code-host-rows-pullwork.types.ts";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";
import { fakePull } from "../plugins/fakes/pulls/code-host-pulls.ts";
import { REARM_LABEL } from "../pulls/pr-state/pr-hold-state.ts";
import { EXIT } from "./command-line.ts";
import { takeHold } from "./take-hold.ts";

const PULL = 9001;

afterEach(() => forgetActivation());

/** Takes a hold on an armed pull request, where `onRearmMark` stands for what the code host does when asked to add the re-arm label instead of adding it. */
function takenWhereTheMark(onRearmMark?: RowsPullwork["editHeldPullLabel"]) {
  const host = createFakeCodeHost();
  const pull = fakePull(host.rowsWorld, PULL, { armed: true });
  const { editHeldPullLabel } = host.rows;
  const edit: typeof editHeldPullLabel = (request) => (onRearmMark !== undefined && request.label === REARM_LABEL ? onRearmMark(request) : editHeldPullLabel(request));
  substituteCodeHost({ ...host, rows: { ...host.rows, editHeldPullLabel: edit } });
  const pr = { number: PULL, repo: host.rowsWorld.repo, key: "" };
  const { value, stderr } = capturingStderr(() => takeHold({ pr, session: "worker-judge", holders: [], steal: false, until: null }));
  return { code: value, stderr, pull };
}

test("#822's two writes are verified the SAME WAY -- the marker is read back, not "
  + "trusted to `gh pr edit`'s exit code", () => {
  const accepted = takenWhereTheMark(() => {});
  assert.deepEqual(accepted.pull.labels, ["hold:worker-judge"], "the edit was accepted and the marker did not land");
  assert.equal(accepted.pull.armed, false);
  assert.equal(accepted.code, EXIT.CANNOT_ASK, "an exit code says the request was accepted, so the hold must ask the PR what it now carries");
  assert.match(accepted.stderr, /could not mark it `rearm-on-release`/);
  assert.match(accepted.stderr, /`pnpm run pr:release` will therefore leave this PR UNARMED/, "the refusal says what will happen next");
});

test("a re-arm marker whose write is refused is reported as the one that did not land is", () => {
  const refused = takenWhereTheMark(() => { throw new Error("no such label"); });
  assert.equal(refused.code, EXIT.CANNOT_ASK);
  assert.match(refused.stderr, /could not mark it `rearm-on-release`/);
});

test("CONTROL: a re-arm marker that landed is a hold taken, with nothing on stderr", () => {
  const landed = takenWhereTheMark();
  assert.deepEqual(landed.pull.labels, ["hold:worker-judge", REARM_LABEL]);
  assert.deepEqual([landed.code, landed.stderr], [EXIT.DONE, ""]);
});
