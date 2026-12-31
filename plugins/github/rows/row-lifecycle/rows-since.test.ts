/**
 * A11-160 (step 8, review of #1834): A PAGE THAT SAYS ANOTHER FOLLOWS AND NAMES NO CURSOR IS A MALFORMED ANSWER, NOT A WHOLE READ. `foldPage` reads a null cursor as "the read is whole", so a page with
 * `hasNextPage: true` and no `endCursor` used to end the window short and answer the rows so far as if they were all of them. It throws now, in the sync reader's `parsePage` and so in the async one the chairman's watch uses.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../../../src/lib/present.ts";
import type { SinceRead } from "../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";
import type { RowNumberRead } from "./index.types.ts";
import { parsePage, readRowsSince, readRowsSinceAsync } from "./rows-since.ts";

const ASK: SinceRead = { kind: "issues", states: ["OPEN"], orderBy: "CREATED_AT", repo: "o/r", select: "number", newest: 500 };
const page = (pageInfo: Record<string, unknown>, numbers: number[] = [1]) => JSON.stringify({ data: { repository: { issues: { nodes: numbers.map((number) => ({ number })), pageInfo } } } });
class CutShortError extends Error {
  override name = "CutShortError";
}

const endless = (n: number) => page({ hasNextPage: true, endCursor: `c${n}` }, [n]).replace(/"number":\d+/, () => `"number":${n},"createdAt":"2026-01-01T00:00:00Z"`);

const pagesOf = (rows: RowNumberRead[], asked: string[][]) => (arguments_: string[]): string => {
  asked.push(arguments_);
  const from = Number(arguments_.find((argument) => argument.startsWith("after="))?.slice("after=".length).replace(/^c/, "") ?? 0);
  const isMore = from + 100 < rows.length;
  return JSON.stringify({ data: { repository: { pullRequests: { nodes: rows.slice(from, from + 100), pageInfo: { hasNextPage: isMore, endCursor: isMore ? `c${from + 100}` : null } } } } });
};

test("a page with another page after it and no cursor is refused, whether the cursor is absent, null or empty", () => {
  for (const pageInfo of [{ hasNextPage: true }, { hasNextPage: true, endCursor: null }, { hasNextPage: true, endCursor: "" }]) {
    assert.throws(() => parsePage(page(pageInfo), ASK), /hasNextPage and no endCursor/, JSON.stringify(pageInfo));
  }
});

test("CONTROLS: a last page needs no cursor, and a page with one names it", () => {
  assert.deepEqual(parsePage(page({ hasNextPage: false }), ASK), { nodes: [{ number: 1 }], hasNextPage: false, endCursor: null });
  assert.deepEqual(parsePage(page({ hasNextPage: false, endCursor: null }), ASK).endCursor, null);
  assert.deepEqual(parsePage(page({ hasNextPage: true, endCursor: "c1" }), ASK), { nodes: [{ number: 1 }], hasNextPage: true, endCursor: "c1" });
});

test("the async reader rejects such a page and does not answer the rows so far: a read that stopped short is not a read", async () => {
  const asked: string[][] = [];
  await assert.rejects(() => readRowsSinceAsync({ ask: ASK, run: async (arguments_) => { asked.push([...arguments_]); return page({ hasNextPage: true }); } }, { WindowCutShort: CutShortError }), /hasNextPage and no endCursor/);
  assert.equal(asked.length, 1, "it asked once and refused, and did not ask the same page again");
  const rows = await readRowsSinceAsync({ ask: ASK, run: async () => page({ hasNextPage: false }, [3, 2]) }, { WindowCutShort: CutShortError });
  assert.deepEqual(rows.map((row) => row.number), [3, 2]);
});

const POOL = { fromResponse: () => null, rawResponse: () => null, fromRateLimitField: () => null };
const THREE_PAGES = [page({ hasNextPage: true, endCursor: "c1" }, [5, 4]), page({ hasNextPage: true, endCursor: "c2" }, [3, 2]), page({ hasNextPage: false }, [1])];

test("the sync and the async reader ask the same pages in the same order with the same cursors, and answer the same rows", async () => {
  const asked = { sync: [] as string[][], async: [] as string[][] };
  const at = { sync: 0, async: 0 };
  const sync = readRowsSince({ ask: ASK, run: (arguments_) => { asked.sync.push(arguments_); return THREE_PAGES[at.sync++]; } }, { pool: POOL, WindowCutShort: CutShortError });
  const later = await readRowsSinceAsync({ ask: ASK, run: async (arguments_) => { asked.async.push([...arguments_]); return THREE_PAGES[at.async++]; } }, { WindowCutShort: CutShortError });
  assert.deepEqual(asked.async, asked.sync);
  assert.equal(asked.sync.length, 3);
  assert.deepEqual(asked.sync.map((arguments_) => arguments_.filter((argument) => argument.startsWith("after="))), [[], ["after=c1"], ["after=c2"]]);
  assert.deepEqual(later.map((row) => row.number), sync.map((row) => row.number));
  assert.deepEqual(sync.map((row) => row.number), [5, 4, 3, 2, 1]);
});

test("both refuse a window longer than its pages with the same error", async () => {
  const ask: SinceRead = { ...ASK, newest: undefined, since: "2020-01-01T00:00:00Z", maxPages: 2 };
  let reads = 0;
  assert.throws(() => readRowsSince({ ask, run: () => endless(++reads) }, { pool: POOL, WindowCutShort: CutShortError }), (error: unknown) => error instanceof CutShortError && /may be cut short/.test((error as Error).message));
  reads = 0;
  await assert.rejects(() => readRowsSinceAsync({ ask, run: async () => endless(++reads) }, { WindowCutShort: CutShortError }), (error: unknown) => error instanceof CutShortError && /may be cut short/.test((error as Error).message));
});

test("a window of exactly its five pages is read whole, 100 rows a page and by a connection, never a search; one row more is cut short", () => {
  const ask: SinceRead = { kind: "pullRequests", states: ["OPEN", "CLOSED", "MERGED"], orderBy: "CREATED_AT", repo: "o/r", select: "number title createdAt", since: "2026-09-08T00:00:00.000Z", maxPages: 5 };
  const rowsOf = (count: number) => Array.from({ length: count }, (_, i) => ({ number: i + 1, createdAt: new Date(Date.parse(present(ask.since, "the since time of the paged read")) + (count - i) * 1000).toISOString() }));
  const asked: string[][] = [];
  const readWhole = readRowsSince({ ask, run: pagesOf(rowsOf(500), asked) }, { pool: POOL, WindowCutShort: CutShortError });
  assert.equal(readWhole.length, 500, "the connection PROVES the window whole: its fifth page has no next one");
  assert.equal(asked.length, 5, "paged 100 at a time");
  assert.deepEqual(asked.filter((arguments_) => arguments_.includes("--search") || arguments_.includes("--label")), [], "and none is a GitHub search (#5076)");
  assert.ok(asked.every((arguments_) => arguments_[0] === "api" && arguments_[1] === "graphql" && arguments_.some((argument) => /pullRequests\(states:\[OPEN,CLOSED,MERGED\],first:100,after:\$after,orderBy:\{field:CREATED_AT,direction:DESC\}/.test(argument))));
  const over: string[][] = [];
  assert.throws(() => readRowsSince({ ask, run: pagesOf(rowsOf(501), over) }, { pool: POOL, WindowCutShort: CutShortError }), (error: unknown) => error instanceof CutShortError && /may be cut short/.test((error as Error).message));
  assert.equal(over.length, 5, "it read its five pages and no more");
});
