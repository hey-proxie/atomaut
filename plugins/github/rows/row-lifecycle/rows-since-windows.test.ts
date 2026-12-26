// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- `run` answers from a recorded table: no GitHub CLI runs
import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import type { RowsHelpers, SinceRead } from "../../../../src/plugins/contracts/code-host-rows.ts";
import { rowsReadHelpers } from "../../../../src/plugins/rows-light-helpers.ts";
import { WindowCutShort } from "../../../../src/ticket-port/window-cut-short.ts";
import { connectionOf, readsRowsByLabel, readsRowsSince, sinceAnswer } from "../../../../src/packaging/row-state/rows-by-label-fixtures.ts";
import { createRows } from "../index.ts";
import { SINCE_PAGE_SIZE } from "./rows-since.ts";
import type { PullTimes } from "./rows-since-windows.types.ts";

const rows = () => createRows(() => rowsReadHelpers() as unknown as RowsHelpers);
const TRACKER = "a11ign/a11ign";
const LIMIT_TEXT = "GraphQL: API rate limit already exceeded for installation ID 170075049";

beforeEach(() => rows().forgetRefusedReads());

/** A GitHub whose SEARCH allowance is spent: every `--label`/`--search` argv is refused in the incident's words, and the two connection reads answer from `held`. */
function searchSpentGitHub(held: Record<string, unknown>[]) {
  const calls: string[][] = [];
  const run = (arguments_: string[]): string => {
    calls.push(arguments_);
    if (arguments_.includes("--label") || arguments_.includes("--search")) throw new Error(LIMIT_TEXT);
    if (readsRowsSince(arguments_) !== null) return sinceAnswer(arguments_, held as never);
    if (readsRowsByLabel(arguments_) !== null) return connectionOf(held as never);
    throw new Error(`unexpected call: ${arguments_.join(" ")}`);
  };
  return { run, calls };
}
const SINCE_ISO = "2026-10-11T10:00:00.000Z";
const SINCE_MS = Date.parse(SINCE_ISO);
const ago = (minutes: number): string => new Date(SINCE_MS + minutes * 60_000).toISOString();
/**
 * A pull request as a fake writes it: updated at `updated`, merged at `merged` (null for one that was not), into `base`.
 * @param number the pull request's number
 * @param fields the pull request's times and base
 * @param fields.merged when it merged, or null for one that did not
 * @param fields.updated when it was last updated
 * @param fields.base the branch it merged into, `main` by default
 */
const pull = (number: number, { merged, updated, base = "main" }: PullTimes) =>
  ({ number, mergedAt: merged, updatedAt: updated, baseRefName: base, labels: [], files: [] });
const MERGED_PULLS: SinceRead = { kind: "pullRequests", states: ["MERGED"], orderBy: "UPDATED_AT", repo: TRACKER, select: "number mergedAt", since: SINCE_ISO };

test("POSITIVE CONTROL: the window readers answer while every search argv is refused -- and the fake DOES refuse one", () => {
  const held = [pull(3, { merged: ago(30), updated: ago(31) }), pull(2, { merged: ago(-90), updated: ago(20) }), pull(1, { merged: ago(-300), updated: ago(-299) })];
  const { run, calls } = searchSpentGitHub(held);
  assert.throws(() => run(["pr", "list", "--search", "merged:>=2026-10-11"]), /rate limit already exceeded/, "the control: a pass below is not a fake that accepts anything");
  calls.length = 0;
  const merged = rows().readMergedPullRequests({ repo: TRACKER, select: "number", run, base: "main", window: { since: new Date(Date.now() - 45 * 60_000).toISOString() } });
  assert.ok(Array.isArray(merged), "the sweep's window read answered");
  assert.ok(calls.length > 0 && calls.every((arguments_) => !arguments_.includes("--search") && !arguments_.includes("--label")), "and none of its calls was a search");
  assert.ok(Array.isArray(rows().readRowsSince({ ask: { kind: "issues", states: ["CLOSED"], orderBy: "UPDATED_AT", repo: TRACKER, select: "number closedAt", since: SINCE_ISO }, run })), "the haiku report's closed rows answered");
  assert.equal(rows().readMergedPullRequests({ repo: TRACKER, select: "number createdAt", run, window: { since: SINCE_ISO, maxPages: 10 } }).length, 1, "the retrospective's merged list answered: only the row MERGED in the window");
  assert.deepEqual(rows().readRowsByLabel({ label: "ready", state: "OPEN", select: "number", repo: TRACKER, run }).map((row) => row.number), [3, 2, 1], "the board snapshot's ready list answered, from the by-label connection");
  assert.ok(calls.every((arguments_) => !arguments_.includes("--search") && !arguments_.includes("--label")), "and none of those was a search either");
});

test("a read refused for a limit stops every other window read of the tick, and one that is not a limit does not (the shared refusal memory)", () => {
  const lines: string[] = [];
  const probe = "HTTP/2.0 200 OK\r\nX-Ratelimit-Limit: 5000\r\nX-Ratelimit-Remaining: 3948\r\nX-Ratelimit-Resource: graphql\r\n\r\n{}";
  const calls: string[][] = [];
  const refusing = (arguments_: string[]): string => { calls.push(arguments_); if (arguments_.includes("-i")) return probe; throw new Error(LIMIT_TEXT); };
  assert.throws(() => rows().readRowsSince({ ask: MERGED_PULLS, run: refusing, log: (line) => { lines.push(line); } }), /rate limit already exceeded/);
  const asked = calls.length;
  assert.throws(() => rows().readRowsSince({ ask: MERGED_PULLS, run: refusing }), /not asked again this tick/);
  assert.throws(() => rows().readRowsByLabel({ label: "ready", state: "OPEN", select: "number", run: refusing }), /not asked again this tick/, "a by-label read is under the same memory");
  assert.equal(calls.length, asked, "no call was sent after the refusal");
  assert.equal(lines.length, 1);
  assert.match(lines[0], /the pullRequests of a11ign\/a11ign \(MERGED\), since 2026-10-11T10:00:00.000Z/, "and the line names what was asked");
  rows().forgetRefusedReads();
  assert.throws(() => rows().readRowsSince({ ask: MERGED_PULLS, run: () => { throw new Error("gh: 502"); } }), /502/);
  assert.doesNotThrow(() => rows().readRowsSince({ ask: MERGED_PULLS, run: (arguments_) => sinceAnswer(arguments_, []) }), "a refusal that is not a limit is not remembered: the next ask goes through");
});

test("the window ends at the first row before it, and no page past that is asked", () => {
  const inside = Array.from({ length: 120 }, (_, i) => pull(1000 - i, { merged: ago(200 - i), updated: ago(200 - i) }));
  const older = [pull(7, { merged: ago(-500), updated: ago(-500) }), pull(6, { merged: ago(-600), updated: ago(-600) })];
  const { run, calls } = searchSpentGitHub([...inside, ...older, ...older, ...older]);
  const found = rows().readRowsSince({ ask: { ...MERGED_PULLS, select: "number" }, run });
  assert.equal(found.length, 120, "every row of the window, none of the older ones");
  assert.equal(calls.length, 2, "two pages: the second held the first older row, so a third was never asked");
  assert.equal(found.every((row) => Date.parse(row.updatedAt) >= SINCE_MS), true);
});

test("NEGATIVE CONTROL: a window longer than its pages is REFUSED, never returned in part -- and `newest` is the one that truncates, by its own name", () => {
  const all = Array.from({ length: 3 * SINCE_PAGE_SIZE }, (_, i) => pull(5000 - i, { merged: ago(500 - i), updated: ago(500 - i) }));
  const { run } = searchSpentGitHub(all);
  const ask: SinceRead = { ...MERGED_PULLS, select: "number" };
  assert.throws(() => rows().readRowsSince({ ask: { ...ask, maxPages: 2 }, run }), (error: Error) => error instanceof WindowCutShort && /may be cut short/.test(error.message));
  assert.equal(rows().readRowsSince({ ask: { ...ask, maxPages: 3 }, run }).length, 300, "control: three pages hold it, and then it is read whole");
  assert.equal(rows().readRowsSince({ ask: { kind: "pullRequests", states: ["MERGED"], orderBy: "CREATED_AT", repo: TRACKER, select: "number", newest: 150 }, run }).length, 150, "`newest` stops at its count");
  assert.throws(() => rows().readRowsSince({ ask: { ...ask, since: undefined as never }, run }), /needs `since` or `newest`/, "and a read bounded by neither is refused");
  assert.throws(() => rows().readRowsSince({ ask: { ...ask, since: "yesterday-ish" }, run }), /is not a time/);
  assert.throws(() => rows().foldPage({ ask: { ...ask, maxPages: 1 }, rows: [], page: { nodes: [{ updatedAt: SINCE_ISO }], hasNextPage: true, endCursor: "c" }, pagesRead: 1 }), WindowCutShort);
});

test("a payload that is not a connection THROWS: `could not read` is never an empty window", () => {
  const ask: SinceRead = { kind: "issues", states: ["CLOSED"], orderBy: "UPDATED_AT", repo: TRACKER, select: "number closedAt", since: SINCE_ISO };
  assert.throws(() => rows().readRowsSince({ ask, run: () => JSON.stringify({ errors: [{ message: "Could not resolve to a Repository" }] }) }), /did not come back as a connection: Could not resolve/);
  rows().forgetRefusedReads();
  assert.throws(() => rows().readRowsSince({ ask, run: () => "not json" }));
  assert.deepEqual(rows().readRowsSince({ ask, run: (arguments_) => sinceAnswer(arguments_, []) }), [], "control: an empty window that WAS read is `[]`");
});

test("merged pull requests are kept by their own `mergedAt` and `base`: a row merely UPDATED in the window, or merged elsewhere, is not a merge in it", () => {
  const held = [
    pull(4, { merged: ago(50), updated: ago(50) }),
    pull(3, { merged: ago(30), updated: ago(40), base: "release" }),
    pull(2, { merged: ago(-3000), updated: ago(20) }),
  ];
  const { run } = searchSpentGitHub(held);
  const got = rows().readMergedPullRequests({ repo: TRACKER, select: "number", run, window: { since: SINCE_ISO }, base: "main" });
  assert.deepEqual(got.map((row) => row.number), [4], "the one merged into `main` inside the window");
  assert.deepEqual(rows().readMergedPullRequests({ repo: TRACKER, select: "number", run, window: { since: SINCE_ISO } }).map((row) => row.number), [4, 3],
    "control: without `base` the release merge is in, and the one merged days ago and commented on today is out");
});
