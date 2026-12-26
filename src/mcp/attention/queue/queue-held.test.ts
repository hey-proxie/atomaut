// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- pure functions over a queue read; nothing is run and no network is reached
/**
 * HEY-297: a host stood idle with 8 runs queued and 2 of 3 slots free, and nothing said so
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ViewEntry } from "../../../ticket-mode/board-view/view-types-and-filters.ts";
import { healthOf, MINUTE, NOW, queueOf } from "../../board/board-cases.test.support.ts";
import { attentionItems } from "../../needs-attention.ts";
import { queueHeldItems } from "./queue-held.ts";

const SHARED = "atomaut:src/mcp/needs-attention.ts";
const ticket = (key: string) => ({ key, title: key, description: "", url: "", branch: key.toLowerCase(), status: "Backlog", statusOrder: 0, team: "HEY", project: null, priority: 0 });
const run = (key: string, fields: Partial<ViewEntry>): ViewEntry => ({ ticket: ticket(key), phase: "queued", projectRepo: "atomaut", repos: [], model: "opus", effort: "high", ...fields }) as ViewEntry;
const holder = run("HEY-284", { phase: "running", paths: [SHARED] });
const onFile = (key: string, queuedAt: number, fields: Partial<ViewEntry> = {}): ViewEntry => run(key, { paths: [SHARED], queuedAt, ...fields });
const blocked = (key: string, by: string): ViewEntry => run(key, { paths: [`atomaut:src/${key}.ts`], blockers: [{ key: by, state: "started", status: "In Progress", pulls: {} }] });
const idle = (minutes: number, freeSlots = 2) => healthOf({ idleHeldForMs: minutes * MINUTE, freeSlots });

const BOARD = [holder, onFile("HEY-285", 20), onFile("HEY-280", 10), onFile("HEY-282", 30), onFile("HEY-296", 40), ...["HEY-1", "HEY-2", "HEY-3", "HEY-4"].map((key) => blocked(key, "HEY-99"))];

test("HEY-297: after 10 minutes one line names the file that holds the most runs, who has it, and Start anyway for the oldest run held on it", () => {
  assert.deepEqual(queueHeldItems(queueOf(BOARD), idle(14)), [{ kind: "queue-held", key: null, since: NOW - 14 * MINUTE,
    reason: "2 slots are free and none of 8 queued runs can start, for 14 min: src/mcp/needs-attention.ts holds 4 of them (HEY-284 has it)",
    act: "start_anyway(key: \"HEY-280\", reason: \"<why it may run beside HEY-284>\", confirm: true)" }]);
});

test("HEY-297: the line appears at 10 minutes and not before, and never on a paused board, one that holds on purpose, or one with nothing queued or no free slot", () => {
  assert.equal(queueHeldItems(queueOf(BOARD), idle(10)).length, 1);
  assert.deepEqual(queueHeldItems(queueOf(BOARD), healthOf({ idleHeldForMs: 10 * MINUTE - 1, freeSlots: 2 })), []);
  assert.deepEqual(queueHeldItems(queueOf(BOARD, { paused: true }), idle(14)), []);
  assert.deepEqual(queueHeldItems(queueOf(BOARD), healthOf({ idleHeldForMs: null, holding: "8 queued, and the host's load is past its 16 cores" })), []);
  assert.deepEqual(queueHeldItems(queueOf([holder]), idle(14)), []);
  assert.deepEqual(queueHeldItems(queueOf(BOARD), idle(14, 0)), []);
  assert.deepEqual(queueHeldItems(queueOf(BOARD), null), []);
});

test("HEY-297: a run that has a reservation does not have the file while it is queued: the line names the run at work", () => {
  const reserving = onFile("HEY-280", 10, { reservedSince: 100, paths: [SHARED, "atomaut:src/b.ts"] });
  const newer = run("HEY-300", { paths: ["atomaut:src/b.ts"], queuedAt: 50 });
  const [item] = queueHeldItems(queueOf([holder, reserving, newer, onFile("HEY-301", 60)]), idle(11, 1));
  assert.match(item.reason, /^1 slot is free and none of 3 queued runs can start, for 11 min: src\/mcp\/needs-attention\.ts holds 2 of them \(HEY-284 has it\)$/);
});

test("HEY-297: a file held only by a reservation is named with the run that reserves it, and a tie goes to the first file by name", () => {
  const reserving = run("HEY-280", { paths: ["atomaut:src/b.ts"], queuedAt: 10, reservedSince: 100, blockers: blocked("x", "HEY-99").blockers });
  const [item] = queueHeldItems(queueOf([reserving, run("HEY-300", { paths: ["atomaut:src/b.ts"], queuedAt: 50 })]), idle(11));
  assert.match(item.reason, /: src\/b\.ts holds 1 of them \(HEY-280 has it\)$/);
  assert.match(item.act, /^start_anyway\(key: "HEY-300"/);
  const two = run("HEY-284", { phase: "running", paths: ["atomaut:src/z.ts", "atomaut:src/a.ts"] });
  const [tied] = queueHeldItems(queueOf([two, run("HEY-1", { paths: ["atomaut:src/z.ts"] }), run("HEY-2", { paths: ["atomaut:src/a.ts"] })]), idle(11));
  assert.match(tied.reason, /: src\/a\.ts holds 1 of them/);
});

test("HEY-297: a run that also waits on a ticket is not offered Start anyway: the act says to wait for the ticket", () => {
  const blockers = blocked("x", "HEY-99").blockers;
  const [item] = queueHeldItems(queueOf([holder, onFile("HEY-280", 10, { blockers })]), idle(11));
  assert.equal(item.act, "no board action: wait for HEY-99");
});

test("HEY-297: when no run waits on a file, the line names the ticket that blocks the most runs", () => {
  const [item] = queueHeldItems(queueOf([blocked("HEY-1", "HEY-99"), blocked("HEY-2", "HEY-99"), blocked("HEY-3", "HEY-7")]), idle(12));
  assert.equal(item.reason, "2 slots are free and none of 3 queued runs can start, for 12 min: HEY-99 blocks 2 of them");
  assert.equal(item.act, "no board action: wait for HEY-99");
  const [unnamed] = queueHeldItems(queueOf([run("HEY-1", { paths: [] })]), idle(12));
  assert.equal(unnamed.reason, "2 slots are free and none of 1 queued run can start, for 12 min");
  assert.equal(unnamed.act, "board_status says what holds each queued run");
});

test("HEY-297: a run held with no file named, which Start anyway passes, is offered it", () => {
  const wholeRepository = run("HEY-284", { phase: "running" });
  const [item] = queueHeldItems(queueOf([wholeRepository, onFile("HEY-280", 10)]), idle(11));
  assert.match(item.reason, /: HEY-284 blocks 1 of them$/);
  assert.match(item.act, /^start_anyway\(key: "HEY-280"/);
});

test("HEY-297: needs_attention lists the item in the watching lane", () => {
  const listed = attentionItems({ asks: [], queue: queueOf(BOARD), health: idle(14) }, NOW).filter(({ kind }) => kind === "queue-held");
  assert.deepEqual(listed.map(({ lane }) => lane), ["watching"]);
});
