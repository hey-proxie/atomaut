/** Whether a suite may start when no board answers (HEY-552): the decision over made-up figures of a 16-core host. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { hostSample } from "../ticket-mode/host-pressure/samples.test.support.ts";
import { localWait, ROOM_BYTES } from "./local-admission.ts";
import type { LocalFacts } from "./local-admission.types.ts";

const GB = 1024 ** 3;
const calm = { state: "calm" as const, why: "nothing is stalling", quiet: 0 };
const pressure = { state: "pressure" as const, why: "made up", quiet: 0 };
const sample = hostSample({ cores: 16, totalBytes: 64 * GB, availableBytes: 40 * GB });
const facts = (changes: Partial<LocalFacts> = {}): LocalFacts => ({ sample, state: calm, running: 1, hasSocket: true, hasLease: false, isOldest: true, ...changes });

test("a calm host with room starts one more", () => {
  assert.equal(localWait(facts()), null);
});

test("no suite starts under pressure, with or without a lease", () => {
  for (const hasLease of [false, true]) assert.match(localWait(facts({ state: pressure, hasLease, running: 0 })) ?? "", /under pressure \(made up\)/);
});

test("no suite starts on a host under its memory floor", () => {
  const short = hostSample({ cores: 16, totalBytes: 64 * GB, availableBytes: GB });
  assert.notEqual(localWait(facts({ sample: short, running: 0, hasLease: true })), null);
});

test("with no board at all the longest waiting suite starts whenever none runs, whatever the host says", () => {
  assert.equal(localWait(facts({ hasSocket: false, running: 0, state: pressure })), null);
  assert.notEqual(localWait(facts({ hasSocket: false, running: 0, isOldest: false })), null, "runs started together take turns");
  assert.notEqual(localWait(facts({ hasSocket: false, running: 1, state: pressure })), null);
});

test("with no lease each suite counts as three cores of those left beside the reserve", () => {
  assert.equal(localWait(facts({ running: 2 })), null);
  assert.match(localWait(facts({ running: 6 })) ?? "", /waits for cores: 6 suites run/);
  assert.equal(localWait(facts({ running: 6, hasLease: true })), null);
});

test("with no lease 4 GB must be free above what the host keeps", () => {
  assert.equal(ROOM_BYTES, 4 * GB);
  const tight = hostSample({ cores: 16, totalBytes: 64 * GB, availableBytes: 9 * GB });
  assert.match(localWait(facts({ sample: tight, running: 0 })) ?? "", /waits for memory/);
  assert.equal(localWait(facts({ sample: tight, hasLease: true })), null);
});

test("with no lease only the run that has waited longest may start", () => {
  assert.match(localWait(facts({ isOldest: false })) ?? "", /waits its turn/);
  assert.equal(localWait(facts({ isOldest: false, hasLease: true })), null);
});
