import assert from "node:assert/strict";
import { test } from "node:test";

import type { PullRecordCheck } from "../../plugins/contracts/code-host-pull-record.types.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeTracker } from "../../plugins/fakes/tracker.ts";
import { mcpRoutes } from "../board-routes/mcp-routes.ts";
import { checkFailuresOf, MAX_CANCELLED_LOGS, MAX_LOGS } from "./read-failures.ts";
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
    ["old", "cancelled, and no log of it could be read"],
  ]);
});

test("only the first few red checks' logs are read", async () => {
  const host = createFakeCodeHost();
  const failures = await checkFailuresOf(host, Array.from({ length: MAX_LOGS + 1 }, (_, at) => check(`c${at}`, "FAILURE", job(at))), 2000);
  assert.equal(host.calls.filter((made) => made.startsWith("readCheckLog")).length, MAX_LOGS);
  assert.match(failures.at(-1)?.note ?? "", /^log not read/);
});

test("HEY-680: a cancelled job a run was ended for is explained from its log, and one the cancel only stopped is not", async () => {
  const host = createFakeCodeHost();
  host.checksAndClaims.logs.set(job(1), "2027-01-01T15:29:02.1Z ##[error]ENDED EARLY: job `unit` failed at step `Run pnpm test`");
  host.checksAndClaims.logs.set(job(2), "##[error]The operation was canceled.");
  const [ended, stopped] = await checkFailuresOf(host, [check("unit", "CANCELLED", job(1)), check("sleeps", "CANCELLED", job(2))], 2000);
  assert.match(ended.excerpt ?? "", /ENDED EARLY: job `unit` failed at step/);
  assert.deepEqual([stopped.excerpt, stopped.note], [null, "cancelled, so its log names no failure"]);
});

test("HEY-680: cancelled checks take no log from the red ones, and are read up to their own limit", async () => {
  const host = createFakeCodeHost();
  const cancelled = Array.from({ length: MAX_CANCELLED_LOGS + 1 }, (_, at) => check(`c${at}`, "CANCELLED", job(at)));
  const failures = await checkFailuresOf(host, [...cancelled, check("gate", "FAILURE", job(100))], 2000);
  assert.equal(host.calls.filter((made) => made.startsWith("readCheckLog")).length, MAX_CANCELLED_LOGS + 1);
  assert.equal(failures.at(-2)?.note, `log not read: only the first ${MAX_CANCELLED_LOGS} cancelled checks' logs are`);
  assert.doesNotMatch(failures.at(-1)?.note ?? "", /^log not read/);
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
