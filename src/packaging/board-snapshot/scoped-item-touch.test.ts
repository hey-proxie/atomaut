// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the fake code host's rows answer the board from a world held in memory (A11-160, step 8); the few cases that hand the snapshot a malformed answer do it through a `run` that returns a string, and nothing here calls or spawns gh (#1352, route (a))
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { forgetProcessSnapshot, PROJECT_NUMBER, PROJECT_OWNER, withBoardSnapshot } from "../../board/board-snapshot.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { REPO } from "../../project/project-identity.ts";
import { board, boardOfPages, sweepOnce } from "./board-snapshot-fixture.ts";

afterEach(() => forgetActivation());

/**
 * A board of pages on the fake code host: the operations the snapshot asked of it, by name; and a count of the board pages and the ready lists.
 * @param pages the number of pages the board holds
 */
function recordingBoard(pages: number) {
  const fake = board();
  boardOfPages(fake.world, pages);
  return { ...fake, boardPages: () => fake.asked("boardItemsPageOf").length, readyLists: () => fake.asked("readRowsByLabel").length };
}

const quietIO = { mkdir: () => {}, writeFile: () => {}, log: () => {}, exists: () => true };

test("#1275 WIRING: a mutation that names its item makes ONE read, the scoped one -- no board page, no ready list", () => {
  forgetProcessSnapshot();
  const fake = recordingBoard(6);
  fake.world.failures.set("touchedItemTextOf", new Error("the touched read is refused"));
  let isRan = false;
  assert.throws(() => withBoardSnapshot(() => { isRan = true; }, { ...quietIO, touches: 725 }),
    /could not read Project 1's item for #725/);
  assert.deepEqual(fake.calls.map((call) => ({ op: call.op, owner: call.request.owner, repo: call.request.repo, project: call.request.project, issue: call.request.issue })),
    [{ op: "touchedItemTextOf", owner: PROJECT_OWNER, repo: REPO, project: PROJECT_NUMBER, issue: 725 }],
    "exactly one read of the code host, the item of #725 on the project -- the read the pure half leaves to this file");
  assert.equal(isRan, false, "and a refused read still means no mutation (#399)");
});

test("#1275: the same wrapper with no `touches` still sweeps the board -- what every one-item move paid before", () => {
  const fake = recordingBoard(6);
  sweepOnce(quietIO);
  assert.equal(fake.boardPages(), 6, "six pages of 100 at today's 555 items -- and one more per hundred rows filed");
  assert.equal(fake.readyLists(), 1, "plus #747's ready-issue list, which is a GraphQL connection read too");
});

test("#1275: a FULL snapshot this process already holds covers a scoped move, with no further read (#852)", () => {
  forgetProcessSnapshot();
  const fake = recordingBoard(2);
  withBoardSnapshot(() => {}, { ...quietIO, fetchReady: () => [] });
  const callsAfterTheSweep = fake.calls.length;
  let isRan = false;
  withBoardSnapshot(() => { isRan = true; }, { ...quietIO, touches: 725 });
  assert.equal(fake.calls.length, callsAfterTheSweep, "the board already covers the item");
  assert.equal(isRan, true);
});

test("#1275: `touches` that names no issue refuses in the wrapper before the code host is asked anything", () => {
  forgetProcessSnapshot();
  const fake = recordingBoard(1);
  let isRan = false;
  assert.throws(() => withBoardSnapshot(() => { isRan = true; }, { ...quietIO, touches: [] as number[] }),
    /`touches` must name the issue\(s\) this mutation changes/);
  assert.equal(isRan, false);
  assert.equal(fake.calls.length, 0);
});
