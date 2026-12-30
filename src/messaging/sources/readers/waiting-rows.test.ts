import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { failingGithub, fakeGithub, healthy, REPO, WAITING, waitingRow } from "./readers-fixture.test.support.ts";
import { readWaitingRows } from "./waiting-rows.ts";

describe("readWaitingRows (the `ready` placeholder's count)", () => {
  test("a ready row with no hold is waiting; a held, blocked or answer-awaiting row and a pull request are not", async () => {
    const github = healthy({ waiting: [
      waitingRow(1), waitingRow(2, ["ready", "blocked"]), waitingRow(3, ["ready", "hold:worker-9"]), waitingRow(4, ["ready", "answer:ceo"]), { ...waitingRow(5), pull_request: {} }, waitingRow(6, ["ready", "hold"]),
    ] });
    assert.deepEqual(await readWaitingRows({ github, repo: REPO }), [{ number: 1 }], "only row 1, the positive control, is waiting");
  });

  test("a failing call throws, and so does an answer that is not a list (no rows read is not 'none waiting')", async () => {
    await assert.rejects(readWaitingRows({ github: failingGithub(), repo: REPO }), /502/);
    await assert.rejects(readWaitingRows({ github: fakeGithub({ [WAITING]: { message: "Not Found" } }), repo: REPO }), /array was expected/);
  });
});
