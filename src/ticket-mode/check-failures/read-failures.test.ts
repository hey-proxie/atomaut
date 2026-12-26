// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the code host and tracker are the fakes in memory; no network is reached
import assert from "node:assert/strict";
import { test } from "node:test";
import type { PullRecordCheck } from "../../plugins/contracts/code-host-pull-record.types.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeTracker } from "../../plugins/fakes/tracker.ts";
import { mcpRoutes } from "../board-routes/mcp-routes.ts";
import { checkFailuresOf, MAX_LOGS } from "./read-failures.ts";
import type { ReadFailures } from "./read-failures.types.ts";

const job = (at: number): string => `https://github.com/o/r/actions/runs/1/job/${at}`;
const check = (name: string, conclusion: string, detailsUrl: string | null): PullRecordCheck => ({ name, status: "COMPLETED", conclusion, required: true, detailsUrl });

test("each red check is explained from its own log, a green or running one is left out, and a log that cannot be read does not fail the rest", async () => {
  const host = createFakeCodeHost();
  host.checksAndClaims.logs.set(job(1), "VERDICT fail: 1 of 2 tests failed");
  const failures = await checkFailuresOf(host, [check("unit", "FAILURE", job(1)), check("lint", "SUCCESS", job(2)), check("gone", "FAILURE", job(3)), check("status", "FAILURE", null), check("old", "CANCELLED", job(4))], 2000);
  assert.deepEqual(failures.map(({ name, excerpt, note }) => [name, excerpt ?? note]), [
    ["unit", "VERDICT fail: 1 of 2 tests failed\nlast lines before the step failed:\nVERDICT fail: 1 of 2 tests failed"],
    ["gone", "its log could not be read: its address names no job, or the host refused"],
    ["status", "its log could not be read: its address names no job, or the host refused"],
    ["old", "cancelled, so its log names no failure"],
  ]);
});

test("only the first few red checks' logs are read", async () => {
  const host = createFakeCodeHost();
  const failures = await checkFailuresOf(host, Array.from({ length: MAX_LOGS + 1 }, (_, at) => check(`c${at}`, "FAILURE", job(at))), 2000);
  assert.equal(host.calls.filter((made) => made.startsWith("readCheckLog")).length, MAX_LOGS);
  assert.match(failures.at(-1)?.note ?? "", /^log not read/);
});

test("the board's record route answers failures only when asked, and reads no log otherwise", async () => {
  const host = createFakeCodeHost();
  host.seedPull("o/r", 7, { record: { checks: [check("unit", "FAILURE", job(1))] } });
  host.checksAndClaims.logs.set(job(1), "boom");
  const dependencies = { source: createFakeTracker([]), now: () => 0, codeHost: host, repositories: async () => ["o/r"] };
  const read = async (query: string) => {
    const routed = await mcpRoutes(dependencies, { method: "GET", path: "/api/pulls/record", body: {}, query: new URLSearchParams(query) });
    return routed?.[1] as ReadFailures;
  };
  const plain = await read("pull=r%237");
  assert.equal(plain.failures, undefined);
  assert.equal(host.calls.filter((made) => made.startsWith("readCheckLog")).length, 0);
  const withFailures = await read("pull=r%237&failures=1");
  assert.match(withFailures.failures?.[0]?.excerpt ?? "", /boom/);
});
