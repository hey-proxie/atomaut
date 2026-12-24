// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the fake code host's rows answer the board from a world held in memory (A11-160, step 8); the few cases that hand the snapshot a malformed answer do it through a `run` that returns a string, and nothing here calls or spawns gh (#1352, route (a))
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { forgetProcessSnapshot, PROJECT_NUMBER, withBoardSnapshot } from "../../board/board-snapshot.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { board, failedProcess, quiet } from "./board-snapshot-fixture.ts";

afterEach(() => forgetActivation());

/**
 * A board whose page read fails every time, with `stdout` as the response body when one is given.
 * @param message the error message the failed read reports
 * @param stdout the response body the read printed before it failed, when it printed one
 */
function refusingBoard(message: string, stdout?: string) {
  const fake = board();
  fake.world.failures.set("boardItemsPageOf", failedProcess(message, stdout));
  return { ...fake, requests: () => fake.asked("boardItemsPageOf").length };
}

const PROJECT_2_NOT_FOUND = JSON.stringify({ data: { organization: { projectV2: null } }, errors: [{ type: "NOT_FOUND",
  path: ["organization", "projectV2"], message: `Could not resolve to a ProjectV2 with the number ${PROJECT_NUMBER}.` }] });

test("#1425: 7 full-route mutations against an unreadable Project make ONE request, and none mutates", () => {
  forgetProcessSnapshot();
  const fake = refusingBoard("Command failed: gh api graphql", PROJECT_2_NOT_FOUND);
  let mutations = 0;
  const messages: string[] = [];
  for (let attempt = 0; attempt < 7; attempt += 1) {
    try {
      withBoardSnapshot(() => { mutations += 1; }, { ...quiet });
    } catch (error) {
      messages.push((error as Error).message);
    }
  }
  assert.equal(fake.requests(), 1, "the first sweep's refusal is recorded, and the other six refuse from it");
  assert.equal(mutations, 0);
  assert.equal(messages.length, 7);
  for (const message of messages) {
    assert.match(message, /NOT_FOUND \(organization\.projectV2\): Could not resolve to a ProjectV2 with the number 1/);
  }
  forgetProcessSnapshot();
});

test("#1425 CONTROL: a full-route failure that is NOT project-unreadable is read again on every mutation", () => {
  forgetProcessSnapshot();
  const fake = refusingBoard("Command failed: gh api graphql\nerror connecting to api.github.com");
  for (let i = 0; i < 3; i += 1) {
    assert.throws(() => withBoardSnapshot(() => {}, { ...quiet }), /could not read Project/);
  }
  assert.equal(fake.requests(), 3);
  forgetProcessSnapshot();
});
