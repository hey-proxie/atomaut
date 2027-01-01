/**
 * How a check-in burst is read (HEY-660, `scripts/check-in-burst/`), on a fixed recording.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { holdsOf, report } from "../../../scripts/check-in-burst/host/analyse-program.ts";
import { asking } from "../../../scripts/check-in-burst/host/inspector.ts";
import { splitCall } from "../../../scripts/check-in-burst/host/parts.ts";
import type { CpuProfile } from "./loop-holds.types.ts";

const call = { id: "check-in", kind: "check_in" as const, startedAt: 0, readyMs: 700, sentMs: 700, answeredMs: 3700, isOk: true, latePhrases: 0 };
const record = { startedAt: 10_000, loopDelayMs: 12, cpuMs: 300, requests: [
  { route: "/api/host", createdAt: 10_500, headersAt: 12_900, endedAt: 12_950 },
  { route: "/api/budget", createdAt: 10_500, headersAt: 10_600, endedAt: 10_700 },
] };

/** A profile of 3 s: idle for 500 ms, busy in `slow` for 2,000 ms, idle for 500 ms. */
const profile: CpuProfile = {
  nodes: [
    { id: 1, callFrame: { functionName: "(root)", url: "", lineNumber: -1 }, children: [2, 3] },
    { id: 2, callFrame: { functionName: "(idle)", url: "", lineNumber: -1 } },
    { id: 3, callFrame: { functionName: "slow", url: "file:///tool/src/a.ts", lineNumber: 4 } },
  ] as CpuProfile["nodes"],
  startTime: 0, endTime: 3_000_000, samples: [2, 3, 3, 2], timeDeltas: [500_000, 1_000_000, 1_000_000, 500_000],
};

test("a call's wait is split into its parts, the longest first", () => {
  const split = splitCall(call, record);
  assert.deepEqual(split.parts.slice(0, 3), [
    { name: "waiting for the board's answer to /api/host", ms: 2400 },
    { name: "connecting, and starting the tool", ms: 700 },
    { name: "SSH transfer and the tool's own process", ms: 550 },
  ]);
  assert.equal(split.hostReadMs, 2450);
  assert.equal(split.isLate, true);
  assert.deepEqual(split.span, { from: 10_500, to: 12_950 });
});

test("a request never answered waited as long as the call, and a slow ticket read without /api/host is not late", () => {
  const unanswered = splitCall(call, { ...record, requests: [{ route: "/api/host", createdAt: 10_500 }] });
  assert.deepEqual(unanswered.parts[0], { name: "waiting for the board's answer to /api/host", ms: 3000 });
  assert.equal(unanswered.hostReadMs, 3000);
  assert.equal(splitCall({ ...call, kind: "ticket" }, { ...record, requests: [] }).isLate, false);
});

test("a thread busy for over 1 s is a hold, named with what ran and placed on the host's clock", () => {
  assert.deepEqual(holdsOf({ thread: "main", epochOffsetMs: 10_000, profile }, "/tool"), [{ thread: "main", from: 10_500, to: 12_500, ms: 2000, running: "slow at src/a.ts:5" }]);
});

test("the report names the hold of a late call, says when the thread was idle, and when nothing was late", () => {
  const calls = [splitCall(call, record)];
  const burst = { number: 1, isProfiled: true, hasProfile: true, isVoid: false, calls, boardHostMs: [355], failed: 0, latePhrases: 0 };
  const holds = holdsOf({ thread: "main", epochOffsetMs: 10_000, profile }, "/tool");
  assert.match(report([{ ...burst, holds }]), /^The board thread was held: slow at src\/a\.ts:5, for 2000 ms, during a late call\./);
  assert.match(report([{ ...burst, holds: [] }]), /^The board thread was not held during a late call; the longest part of a late call was waiting for the board's answer to \/api\/host, 2400 ms\./);
  assert.match(report([{ ...burst, holds: [], calls: [] }]), /^No call was late while the board was profiled\./);
});

test("a late call of a burst with no profile says nothing about the board thread", () => {
  const calls = [splitCall(call, record)];
  const burst = { number: 1, isProfiled: false, hasProfile: false, isVoid: false, calls, holds: [], boardHostMs: [], failed: 0, latePhrases: 0 };
  const said = report([burst, { ...burst, number: 2, isProfiled: true }]);
  assert.match(said, /^No call was late while the board was profiled\./);
  assert.match(said, /\| 2 \| yes .*\| no profile \|/);
});

test("a call given up on is late, and a request that ended with no answer waited only its own time", () => {
  const givenUp = { ...call, kind: "ticket" as const, readyMs: 60_000, sentMs: 0, answeredMs: 60_000, isOk: false, isGivenUp: true };
  assert.equal(splitCall(givenUp, null).isLate, true);
  const refused = splitCall(call, { ...record, requests: [{ route: "/api/host", createdAt: 10_500, endedAt: 10_510 }] });
  assert.deepEqual(refused.parts.find(({ name }) => name.includes("waiting")), { name: "waiting for the board's answer to /api/host", ms: 10 });
});

test("a command the inspector never answers fails, as one whose thread ended does", async () => {
  await assert.rejects(asking(() => undefined, 10).post("Profiler.stop"), /Profiler\.stop was not answered within 10 ms/);
  const thread = asking(() => undefined);
  const posted = thread.post("Profiler.stop");
  thread.drop();
  await assert.rejects(posted, /connection ended/);
});
