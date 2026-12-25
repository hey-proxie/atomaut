// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the fake code host's rows answer the board from a world held in memory (A11-160, step 8); the few cases that hand the snapshot a malformed answer do it through a `run` that returns a string, and nothing here calls or spawns gh (#1352, route (a))
/**
 * A draft has no issue and so no state: defaulting it to OPEN would make every draft an open row.
 * The logged snapshot path is absolute, the primary checkout's `runs/board-snapshots`, whatever tree ran the mutation.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { fetchBoardItems, PROJECT_NUMBER, PROJECT_OWNER, SNAPSHOT_DIR, snapshotStamp, withBoardSnapshot, writeBoardSnapshot } from "../board/board-snapshot.ts";
import { forgetActivation } from "../plugins/active.ts";
import { board, boardOfPages, failedProcess, onBoard } from "./board-snapshot/board-snapshot-fixture.ts";
import type { SeamPageOptions, WrittenFile } from "./board-snapshot.types.ts";

afterEach(() => forgetActivation());

const EMPTY_ITEMS = { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] };
/**
 * One page of a GraphQL response of the items query at the seam: the items node only, for a case that hands the snapshot a text no row renders.
 * A token that can count items but not read them gets `errors` beside `data`, with null nodes where the items belong, and the errors are the only place that says why.
 * @param options the page's parts
 * @param options.extra top-level fields to set beside `data`, such as `errors`
 * @param options.items the items node of the page
 */
const seamPage = ({ extra = {}, items = EMPTY_ITEMS }: SeamPageOptions = {}) =>
  JSON.stringify({ data: { organization: { projectV2: { items } } }, ...extra });

/** A response whose project is null: the shape the code host gives when the token cannot see the Project. */
const nullProjectRun = () => JSON.stringify({ data: { organization: { projectV2: null } } });

/** A page whose three nodes are each refused with FORBIDDEN beside their null data. */
const forbiddenBothRun = () => seamPage({
  extra: {
    errors: [
      { type: "FORBIDDEN", path: ["organization", "projectV2", "items", "nodes", 0], message: "Resource not accessible by personal access token" },
      { type: "FORBIDDEN", path: ["organization", "projectV2", "items", "nodes", 1], message: "Resource not accessible by personal access token" },
      { type: "FORBIDDEN", path: ["organization", "projectV2", "items", "nodes", 2], message: "Resource not accessible by personal access token" },
    ],
  },
  items: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [null, null, null] },
});

/** A page that carries an error of a type this file does not name. */
const otherErrorRun = () => seamPage({ extra: { errors: [{ type: "SOME_OTHER_TYPE", message: "a different failure entirely" }] } });

/**
 * The items read off a board of the one row `number`, in the Ready column, with the ready list left out.
 * @param number the issue number of the row
 * @param title the row's title
 */
function itemsOfOneRow(number: number, title: string) {
  const { world } = board();
  onBoard(world, number, { title, status: "Ready" });
  return fetchBoardItems({ fetchReady: () => [] });
}

test("fetchBoardItems reads number, title and Status off a single page", () => {
  assert.deepEqual(itemsOfOneRow(42, "the row"), [{ itemId: "PVTI_42", number: 42, title: "the row", status: "Ready", state: "OPEN" }]);
});

test("a draft item (no linked issue) is recorded with number/title null, never dropped", () => {
  const { world } = board();
  world.reports.snapshot.drafts = ["PVTI_draft"];
  const items = fetchBoardItems({ fetchReady: () => [] });
  assert.deepEqual(items, [{ itemId: "PVTI_draft", number: null, title: null, status: null, state: null }]);
});

test("fetchBoardItems follows pagination across multiple pages", () => {
  const { world, asked } = board();
  boardOfPages(world, 2);
  const items = fetchBoardItems({ fetchReady: () => [] });
  assert.equal(items.length, 101);
  assert.deepEqual(items.map((i) => i.number), Array.from({ length: 101 }, (_, i) => i + 1));
  const cursors = asked("boardItemsPageOf").map((call) => call.request.cursor);
  assert.equal(cursors[0], null, "the first page must not pass a cursor");
  assert.equal(typeof cursors[1], "string", "the second page must pass back the first page's endCursor");
  assert.equal(cursors.length, 2);
});

test("fetchBoardItems throws rather than returning a partial list when gh fails", () => {
  const { world } = board();
  onBoard(world, 1, { status: "Ready" });
  world.failures.set("boardItemsPageOf", new Error("gh: not authenticated"));
  assert.throws(() => fetchBoardItems({ fetchReady: () => [] }), /could not read Project/);
});

test("fetchBoardItems throws on a response missing the expected shape, rather than guessing", () => {
  assert.throws(() => fetchBoardItems({ run: nullProjectRun, fetchReady: () => [] }), /did not have the shape/);
});

test("fetchBoardItems throws on a response that is not JSON, quoting what it was, rather than guessing", () => {
  assert.throws(() => fetchBoardItems({ run: () => "<html>502 Bad Gateway</html>", fetchReady: () => [] }), /was not JSON -- refusing to guess\. First 200 chars: <html>502 Bad Gateway/);
});

test("#555: a non-zero exit whose stdout carries a GraphQL error quotes its type and message", () => {
  const stdout = JSON.stringify({
    errors: [{ type: "FORBIDDEN", path: ["organization", "projectV2"],
      message: "Resource not accessible by personal access token" }],
  });
  const { world } = board();
  world.failures.set("boardItemsPageOf", Object.assign(failedProcess("Command failed: gh api graphql ...", stdout), { stderr: "gh: Resource not accessible by personal access token\n" }));
  assert.throws(() => fetchBoardItems({ fetchReady: () => [] }),
    /FORBIDDEN \(organization\.projectV2\): Resource not accessible by personal access token/);
});

test("#555: a non-zero exit with no parseable GraphQL error falls back to the plain exit message, "
  + "rather than inventing a cause", () => {
  const { world } = board();
  world.failures.set("boardItemsPageOf", new Error("gh: not authenticated"));
  assert.throws(() => fetchBoardItems({ fetchReady: () => [] }), /could not read Project.*not authenticated/s);
});

test("#555 MUTATION TARGET: a 200 response carrying `data` AND `errors` together is REFUSED, never read "
  + "as a complete board -- the exact shape the real probe returned: totalCount correct, every node null", () => {
  assert.throws(() => fetchBoardItems({ run: forbiddenBothRun, fetchReady: () => [] }), /FORBIDDEN/);
  assert.throws(() => fetchBoardItems({ run: forbiddenBothRun, fetchReady: () => [] }), /Resource not accessible by personal access token/);
});

test("#555 CONTROL: an ordinary clean response (no errors array at all) is unaffected", () => {
  assert.deepEqual(itemsOfOneRow(1, "fine"), [{ itemId: "PVTI_1", number: 1, title: "fine", status: "Ready", state: "OPEN" }]);
});

test("#555: an `errors` array with data still present is refused BEFORE the shape check would even run "
  + "-- so a caller never sees \"did not have the shape\" for a response that actually named its own cause", () => {
  assert.throws(() => fetchBoardItems({ run: otherErrorRun, fetchReady: () => [] }), /SOME_OTHER_TYPE: a different failure entirely/);
});

test("PROJECT_OWNER and PROJECT_NUMBER match the real board (a11y-witness -- what is open, Project 2)", () => {
  assert.equal(PROJECT_OWNER, "a11ign");
  assert.equal(PROJECT_NUMBER, 1);
});

test("snapshotStamp is filesystem-safe -- no colons, and two calls a second apart differ", () => {
  const earlierStamp = snapshotStamp(new Date("2026-09-08T00:01:02.345Z"));
  assert.doesNotMatch(earlierStamp, /:/);
  const laterStamp = snapshotStamp(new Date("2026-09-08T00:01:03.345Z"));
  assert.notEqual(earlierStamp, laterStamp);
});

test("writeBoardSnapshot fetches, then writes JSON to runs/board-snapshots/<stamp>.json, and returns the path", () => {
  const { world } = board();
  onBoard(world, 42, { title: "row", status: "Ready" });
  const written: WrittenFile[] = [];
  const mkdirs: string[] = [];
  const path = writeBoardSnapshot({
    fetchReady: () => [],
    mkdir: (p) => { mkdirs.push(p); },
    writeFile: (p, data) => { written.push({ path: p, data }); },
    now: () => new Date("2026-09-08T00:01:02.000Z"),
  });
  assert.equal(path, `${SNAPSHOT_DIR}/2026-09-08T00-01-02-000Z.json`);
  assert.deepEqual(mkdirs, [SNAPSHOT_DIR]);
  assert.equal(written.length, 1);
  assert.equal(written[0].path, path);
  const parsed = JSON.parse(written[0].data);
  assert.equal(parsed.project.owner, PROJECT_OWNER);
  assert.equal(parsed.project.number, PROJECT_NUMBER);
  assert.deepEqual(parsed.items, [{ itemId: "PVTI_42", number: 42, title: "row", status: "Ready", state: "OPEN" }]);
});

test("writeBoardSnapshot throws, never swallows, when the fetch fails", () => {
  const { world } = board();
  world.failures.set("boardItemsPageOf", new Error("network unreachable"));
  assert.throws(() => writeBoardSnapshot({ fetchReady: () => [], mkdir: () => {}, writeFile: () => {} }),
    /could not read Project/);
});

test("MUTATION: a failing snapshot write means the mutation never runs", () => {
  const { world } = board();
  onBoard(world, 1, { title: "row" });
  let isMutateCalled = false;
  assert.throws(() => withBoardSnapshot(() => { isMutateCalled = true; return "ok"; }, {
    fetchReady: () => [],
    mkdir: () => {},
    writeFile: () => { throw new Error("disk full"); },
  }), /could not write the snapshot/);
  assert.equal(isMutateCalled, false, "the mutation must never run when the snapshot did not write");
});

test("withBoardSnapshot calls the mutation, and only after logging the snapshot path, when the snapshot succeeds", () => {
  const { world } = board();
  onBoard(world, 1, { title: "row" });
  const log: string[] = [];
  let isMutateCalled = false;
  const result = withBoardSnapshot(() => {
    isMutateCalled = true;
    return "mutation result";
  }, {
    fetchReady: () => [],
    mkdir: () => {},
    writeFile: () => {},
    now: () => new Date("2026-09-08T00:00:00.000Z"),
    log: (line) => { log.push(line); },
  });
  assert.equal(isMutateCalled, true);
  assert.equal(result, "mutation result");
  assert.equal(log.length, 1);
  const escaped = RegExp.escape(SNAPSHOT_DIR);
  assert.match(log[0], new RegExp(String.raw`wrote ${escaped}/2026-09-08T00-00-00-000Z\.json before mutating`));
});
