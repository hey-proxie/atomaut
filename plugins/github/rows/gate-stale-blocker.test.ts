/**
 * A11-160 (step 6): WHAT THE RECENTLY CLOSED ROWS READ SENDS AND HOW IT READS THE ANSWER (#3706, #5050).
 * One connection read, newest UPDATE first and no search, and an answer that is no connection is `null`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { RowsHelpers } from "../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";
import { rowsReadHelpers } from "../../../src/plugins/handed-to-plugins/rows-light-helpers.ts";
import { createRows } from "./index.ts";
import { recording } from "./recording-run.test.support.ts";
import { forgetRefusedReads } from "./row-lifecycle/rows-by-label.ts";

const rows = () => createRows(() => rowsReadHelpers() as unknown as RowsHelpers);
const NODES = [{ number: 3723, closedAt: "2026-10-05T22:56:16Z", updatedAt: "2026-10-05T22:56:16Z" }];

test("#3706 (a), #5050: the read is ONE call, a connection ordered by the update time, newest first, and it is no search", () => {
  forgetRefusedReads();
  const read = recording({ data: { repository: { issues: { nodes: NODES } } } });
  assert.deepEqual(rows().recentlyClosedRowsOf({ limit: 100, run: read.run }), NODES);
  assert.equal(read.asked.length, 1);
  const [arguments_] = read.asked;
  assert.deepEqual(arguments_.slice(0, 2), ["api", "graphql"]);
  assert.equal(arguments_.some((argument) => argument === "--search" || argument.includes("sort:updated")), false, "a connection read, never a search");
  assert.match(String(arguments_.find((argument) => argument.startsWith("query="))), /issues\(states:CLOSED,first:\$first,orderBy:\{field:UPDATED_AT,direction:DESC\}\)\{nodes\{number closedAt updatedAt\}\}/, "newest UPDATE first, closedAt and updatedAt");
  forgetRefusedReads();
});

test("#5050: an answer that is no connection is null, never an empty list: errors beside no data, and the old `issue list` array", () => {
  forgetRefusedReads();
  for (const answer of [{ data: { repository: { issues: null } }, errors: [{ message: "x" }] }, NODES, { data: {} }]) {
    assert.equal(rows().recentlyClosedRowsOf({ limit: 100, run: recording(answer).run }), null, JSON.stringify(answer).slice(0, 60));
  }
  assert.throws(() => rows().recentlyClosedRowsOf({ limit: 100, run: recording(new Error("gh refused")).run }), /gh refused/);
  forgetRefusedReads();
});
