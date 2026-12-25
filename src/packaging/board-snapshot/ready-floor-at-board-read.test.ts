// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the fake code host's rows answer the board from a world held in memory (A11-160, step 8); the few cases that hand the snapshot a malformed answer do it through a `run` that returns a string, and nothing here calls or spawns gh (#1352, route (a))
/**
 * The ready-row floor is read independently of the snapshot, so it catches a narrowed Status read that the response's own counts would pass.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { testEach } from "../../lib/test-each.ts";
import { fetchBoardItems } from "../../board/board-snapshot.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { board, failedProcess, onBoard, readyOffBoard } from "./board-snapshot-fixture.ts";

afterEach(() => forgetActivation());

test("fetchBoardItems: every ready row carries a Status -- passes unchanged, same as today's 203 items", () => {
  const { world } = board();
  onBoard(world, 725, { title: "row", status: "Ready", ready: true });
  const items = fetchBoardItems();
  assert.deepEqual(items, [{ itemId: "PVTI_725", number: 725, title: "row", status: "Ready", state: "OPEN" }]);
});

test("#2157: a clean board makes NO discriminating per-issue read -- the extra call is on the refusal "
  + "path only, so a snapshot that accounts for every ready row costs exactly the calls it always did", () => {
  const { world, asked } = board();
  onBoard(world, 725, { title: "row", status: "Ready", ready: true });
  fetchBoardItems();
  assert.equal(asked("touchedItemTextOf").length, 0);
  assert.equal(asked("boardItemsPageOf").length, 1);
  assert.equal(asked("readRowsByLabel").length, 1);
});

test("#747 ACCEPTANCE, MUTATION TARGET: a ready row's fieldValues dropped (the narrowed-connection "
  + "shape) makes fetchBoardItems REFUSE and NAME it, rather than returning it with no Status", () => {
  const { world } = board();
  onBoard(world, 725, { title: "row", status: null, ready: true });
  assert.throws(() => fetchBoardItems(), /1 open ready row\(s\) are not accounted for/);
  assert.throws(() => fetchBoardItems(), /IN THIS READ WITH NO STATUS[\s\S]*#725/);
  assert.throws(() => fetchBoardItems(), (error: Error) => {
    assert.doesNotMatch(error.message, /OFF THE BOARD/);
    return true;
  });
});

test("fetchBoardItems: a ready row missing from the board entirely is also refused and named", () => {
  const { world } = board();
  onBoard(world, 1, { title: "unrelated", status: "Ready" });
  readyOffBoard(world, 725);
  assert.throws(() => fetchBoardItems(), /#725/);
});

test("#2157 ACCEPTANCE, MUTATION TARGET: a ready row with NO item on the Project is refused as OFF THE "
  + "BOARD, and the refusal does NOT tell the reader the board is fine", () => {
  const { world } = board();
  onBoard(world, 1, { title: "unrelated", status: "Ready" });
  readyOffBoard(world, 2093);
  assert.throws(() => fetchBoardItems(), (error: Error) => {
    assert.match(error.message, /OFF THE BOARD -- THE BOARD IS WRONG, NOT THIS READ: #2093/);
    assert.doesNotMatch(error.message, /not the board being wrong/);
    assert.doesNotMatch(error.message, /NOT YET IN THIS QUERY'S PAGES/);
    return true;
  });
});

test("#2157: a ready row the per-issue read DOES find on the Project is refused as a SHORT READ of the "
  + "pagination -- same input to this function, opposite verdict, decided by the world's facts", () => {
  const { world } = board();
  onBoard(world, 1, { title: "unrelated", status: "Ready" });
  onBoard(world, 2093, { status: "Ready", ready: true });
  world.reports.snapshot.notEnumerated = [2093];
  assert.throws(() => fetchBoardItems(), (error: Error) => {
    assert.match(error.message, /NOT YET IN THIS QUERY'S PAGES -- THE READ IS SHORT: #2093/);
    assert.doesNotMatch(error.message, /OFF THE BOARD/);
    return true;
  });
  world.reports.snapshot.notEnumerated = [];
  assert.equal(fetchBoardItems().length, 2, "CONTROL: once the connection enumerates it, the same world is a complete snapshot");
});

test("#2157: the discriminating read is asked ONLY about the rows absent from the items connection -- "
  + "not about the ready rows the page already accounted for", () => {
  const { world, asked } = board();
  onBoard(world, 717, { title: "boarded, no Status", ready: true });
  onBoard(world, 718, { title: "boarded, with Status", status: "Ready", ready: true });
  readyOffBoard(world, 2093);
  assert.throws(() => fetchBoardItems(), /#2093/);
  assert.deepEqual(asked("touchedItemTextOf").map((call) => call.request.issue), [2093]);
});

testEach("#2157: a refused discriminating read is CANNOT TELL, loudly -- the floor still refuses, the rows are still named, and neither arm is asserted on the strength of a read that did not happen", [
  { name: "the refusal is named CANNOT TELL", expect: "match", pattern: /CANNOT TELL off-board from short-read: #2093/ },
  { name: "the read's own refusal is carried", expect: "match", pattern: /FORBIDDEN/ },
  { name: "no off-the-board arm", expect: "doesNotMatch", pattern: /OFF THE BOARD/ },
  { name: "no short-read arm", expect: "doesNotMatch", pattern: /NOT YET IN THIS QUERY'S PAGES/ },
] as const, (expectation) => {
  const { world } = board();
  onBoard(world, 1, { title: "unrelated", status: "Ready" });
  readyOffBoard(world, 2093);
  world.failures.set("touchedItemTextOf", failedProcess("Command failed: gh api graphql",
    JSON.stringify({ errors: [{ type: "FORBIDDEN", path: ["organization", "projectV2"], message: "Resource not accessible by personal access token" }] })));
  assert.throws(() => fetchBoardItems(), (error: Error) => {
    assert[expectation.expect](error.message, expectation.pattern);
    return true;
  });
});

test("fetchBoardItems: two ready rows both missing Status are both named", () => {
  const { world } = board();
  for (const number of [717, 718]) onBoard(world, number, { title: `row ${number}`, ready: true });
  assert.throws(() => fetchBoardItems(), (error: Error) => {
    assert.match(error.message, /2 open ready row\(s\) are not accounted for/);
    for (const number of [717, 718]) assert.match(error.message, new RegExp(String.raw`#${number}\b`));
    return true;
  });
});

test("fetchBoardItems: an empty ready population (fetchReady: () => []) skips the check entirely -- "
  + "every pre-#747 test in this file uses exactly this to isolate the pagination/error-handling behaviour "
  + "they actually test", () => {
  const { world } = board();
  onBoard(world, 1, { title: "row" });
  const items = fetchBoardItems({ fetchReady: () => [] });
  assert.equal(items.length, 1);
});

test("fetchBoardItems: excludeIssueNumber threaded through end-to-end reproduces the #891 fix -- a "
  + "freshly boarded, ready-labelled, Status-less row does NOT refuse when it is the excluded row", () => {
  const { world } = board();
  onBoard(world, 891, { title: "row", ready: true });
  const items = fetchBoardItems({ excludeIssueNumber: 891 });
  assert.deepEqual(items, [{ itemId: "PVTI_891", number: 891, title: "row", status: null, state: "OPEN" }]);
});

test("fetchBoardItems, MUTATION TARGET: excludeIssueNumber naming the WRONG row still refuses -- proving "
  + "the exclusion is by number, not a blanket bypass of the floor", () => {
  const { world } = board();
  onBoard(world, 891, { title: "row", ready: true });
  assert.throws(() => fetchBoardItems({ excludeIssueNumber: 1 }), /#891/);
});
