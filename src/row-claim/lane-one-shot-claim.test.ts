/**
 * A one-shot seat is let through a lane owner's lane for the one row its spawn record names, and for nothing else.
 */
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: LIVE_SESSIONS
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { laneReason } from "./runner-rule.ts";
import { decideClaim } from "../row-claim-program.ts";
import { readStandIns, writeStandIn, STAND_IN_MAX_AGE_MS } from "./lane-stand-in.ts";

const NOW = Date.parse("2026-10-11T12:00:00Z");
const live = ["ceo", "product-manager", "orchestrator", "liaison"];
const seat = "worker-agent-org-832";
const record = { seat, row: 832, owner: "orchestrator", writtenAt: NOW - 60_000 };
const orchestratorRow = ["lane:orchestrator", "in-progress"];
const dependencies = (over: object = {}) => ({ liveSessions: live, standIns: [record], row: 832, now: NOW, ...over });

test("a record naming THAT seat, THAT row and the owner `orchestrator` passes the seat through the lane", () => {
  assert.equal(laneReason(orchestratorRow, seat, dependencies()), null);
});

test("positive control: the same seat and row with NO record is refused", () => {
  const reason = laneReason(orchestratorRow, seat, dependencies({ standIns: [] }));
  assert.match(String(reason), /orchestrator's lane/);
});

test("an ordinary spawned engineer (no record of its own) is refused the same row", () => {
  const reason = laneReason(orchestratorRow, "worker-agent-org-833", dependencies());
  assert.match(String(reason), /orchestrator's lane/);
});

test("the same seat is refused a DIFFERENT row than the record names", () => {
  const reason = laneReason(orchestratorRow, seat, dependencies({ row: 833 }));
  assert.match(String(reason), /orchestrator's lane/);
});

test("no row handed in (a closed row, or a caller that reads no record) honours nothing", () => {
  const reason = laneReason(orchestratorRow, seat, dependencies({ row: undefined }));
  assert.match(String(reason), /orchestrator's lane/);
});

test("a standing non-orchestrator session (`worker-capture`) is still refused the row", () => {
  const reason = laneReason(orchestratorRow, "worker-capture", dependencies());
  assert.match(String(reason), /orchestrator's lane/);
});

test("a `lane:ceo` row is refused to the same seat: a one-shot of one owner is not a one-shot of every owner", () => {
  const reason = laneReason(["lane:ceo", "in-progress"], seat, dependencies());
  assert.match(String(reason), /ceo's lane/);
});

test("a row in two lanes is passed only the lane the record names", () => {
  const reason = laneReason(["lane:orchestrator", "lane:ceo"], seat, dependencies());
  assert.match(String(reason), /ceo's lane/);
});

test("a stale record is not honoured, and a record from the future is not either", () => {
  const stale = { ...record, writtenAt: NOW - STAND_IN_MAX_AGE_MS - 1 };
  assert.ok(laneReason(orchestratorRow, seat, dependencies({ standIns: [stale] })));
  assert.ok(laneReason(orchestratorRow, seat, dependencies({ standIns: [{ ...record, writtenAt: NOW + 1 }] })));
});

test("through decideClaim: the seat proceeds with its record and is refused without it", () => {
  const withRecord = decideClaim(["lane:orchestrator", "ready"], seat, { row: 832, standIns: [record], now: NOW });
  assert.deepEqual(withRecord, { proceed: true });
  const without = decideClaim(["lane:orchestrator", "ready"], seat, { row: 832, standIns: [], now: NOW });
  assert.equal(without.proceed, false);
});

test("the record file round-trips, and an unreadable file is no record", () => {
  const path = join(temporaryDirectory("stand-in-"), "lane-stand-ins.json");
  assert.deepEqual(readStandIns(path), []);
  writeStandIn({ seat, row: 832, owner: "orchestrator" }, { path, now: NOW });
  writeStandIn({ seat, row: 832, owner: "orchestrator" }, { path, now: NOW + 5 });
  assert.deepEqual(readStandIns(path), [{ seat, row: 832, owner: "orchestrator", writtenAt: NOW + 5 }]);
  writeFileSync(path, "{not json");
  assert.deepEqual(readStandIns(path), []);
});
