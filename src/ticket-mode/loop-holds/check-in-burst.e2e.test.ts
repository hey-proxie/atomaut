/**
 * The check-in burst (HEY-660) with no inspector, against a throwaway board: nothing is opened, and the samples say the board thread was held.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import type { CallerFile } from "../../../scripts/check-in-burst/host/analyse.types.ts";
import type { ProcessRecord } from "../../../scripts/check-in-burst/host/parts.types.ts";
import type { Sample } from "../../../scripts/check-in-burst/host/sampling.types.ts";
import { timedRead } from "../../../scripts/loop-load-program/reads.ts";
import type { BurstRun, Form } from "./check-in-burst.e2e.types.ts";
import { assertBurstOf, assertRead, burst } from "./check-in-burst.test.support.ts";

const UNINSPECTED: Form = { options: ["--no-inspector", "--settle=4"], ends: String.raw`1 bursts, \d+ calls failed, inspector never opened` };

test("a burst with no inspector opens none and says from the samples that the board thread was held", { skip: process.platform !== "linux" }, async () => {
  await assertBurstOf(assertUninspected);
});

/** The `run` with no inspector, and what it must show. */
async function assertUninspected(run: BurstRun): Promise<void> {
  const folder = await burst(run, UNINSPECTED);
  assert.deepEqual(readdirSync(folder).filter((name) => name.startsWith("profile")), []);
  assertSampled(folder);
  assertRecorded(folder);
  assertRead(folder, /^The board thread was held during a late call \(burst 1\) and the kept profile does not name what by\./);
  const inspector = await timedRead(run.inspectPort, "/json/list");
  assert.notEqual(inspector.status, 200, "no inspector answers; a board may have taken the port let go");
}

/** Every sample of the run of `folder` has the board's loop and its count of holds. */
function assertSampled(folder: string): void {
  const samples = readFileSync(join(folder, "figures.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line) as Sample);
  assert.deepEqual(samples.filter(({ board, holds }) => board === null || holds === null), []);
}

/** In the run of `folder` the direct read of `/api/host` was answered, and only processes that asked the board wrote a record, each route without its query. */
function assertRecorded(folder: string): void {
  const records = readdirSync(join(folder, "calls")).map((name) => JSON.parse(readFileSync(join(folder, "calls", name), "utf8")) as ProcessRecord);
  assert.deepEqual(records.filter(({ requests }) => requests.length === 0), []);
  assert.deepEqual(records.flatMap(({ requests }) => requests).filter(({ route }) => route.includes("?")), []);
  const { bursts } = JSON.parse(readFileSync(join(folder, "caller.json"), "utf8")) as CallerFile;
  assert.equal(bursts[0].calls.find(({ kind }) => kind === "host-read")?.isOk, true);
}
