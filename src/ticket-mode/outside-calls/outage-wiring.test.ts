/** HEY-503: the places the board's lines pass, and the start of the outage's lines on the board. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { lightPluginDependencies } from "../../plugins/activation/code-host-slot.ts";
import { captureStderr } from "../pool/fixtures/run-setup-fixture.test.support.ts";
import { readMissed, startOutageLines } from "../repeated-reads/board-reads.ts";
import { callOutcomes, createCallLedger } from "./call-outcomes.ts";
import type { CallLedger } from "./call-outcomes.types.ts";
import { githubOutages } from "./outage-lines.ts";
import { outsideClient } from "./outside-client.ts";
import { BREAKER_FAILURES } from "./outside-client/breaker.ts";

const REFUSED = "GitHub is unavailable: 12 calls in a row failed, so it is not asked again until 2026-12-27T18:58:08.000Z";

const unanswered = (): Promise<never> => Promise.reject(new TypeError("fetch failed"));

test("HEY-503: a plugin's line that quotes a refused read states info", async () => {
  const lines = await captureStderr(async () => {
    lightPluginDependencies({ env: {}, stateDir: "", pick: "assigned" }).log(`CI could not be read: ${REFUSED}`);
  });
  assert.deepEqual(lines.map((line) => line.trimEnd()), [`CI could not be read: ${REFUSED} level=info`]);
});

/** A read counted under `key`, of the board on the ledger `calls`, missed twice 11 minutes apart. */
function missedTwice(calls: CallLedger, key: string): void {
  let at = Date.now();
  const miss = { key, service: "github", words: `${key} was not read`, undone: "CI is not counted", everyMs: 10 * 60_000 } as const;
  const board = { now: () => at, calls };
  calls.observe("github", true);
  readMissed(board, miss);
  at += 11 * 60_000;
  calls.observe("github", true);
  readMissed(board, miss);
}

test("HEY-503: started on the board, the thread's client writes the outage's lines, and the board's own reads hand their error to them", async () => {
  const lines = await captureStderr(async () => {
    startOutageLines();
    for (let at = 0; at < BREAKER_FAILURES; at += 1) await assert.rejects(outsideClient.call("github", unanswered, { once: true }));
    githubOutages.sayError();
    for (const failures of [0, BREAKER_FAILURES]) githubOutages.noted("github", { failures, isOpen: failures > 0, retryMs: 1 });
    missedTwice(callOutcomes, "ci A-1");
    missedTwice(createCallLedger(), "ci B-1");
  });
  const errors = lines.filter((line) => line.endsWith("level=error\n"));
  assert.equal(errors.length, 3, lines.join(""));
  assert.match(errors[0], /^ticket:serve: GitHub has not answered for .*, so meanwhile: what reads it or writes to it is not being done level=error/);
  assert.match(errors[1], /seconds?, so meanwhile: CI is not counted level=error/, "the board's lines write it, with what the board's reads say");
  assert.match(errors[2], /^ticket:serve: GitHub has not answered for 11 minutes, so meanwhile: CI is not counted level=error/, "a board on its own ledger says its own");
  assert.ok(lines.some((line) => line.includes("GitHub is not answering") && line.endsWith("level=warn\n")), lines.join(""));
});
