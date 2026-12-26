// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the slot reads, the queue and the clock are stubs; nothing reaches Linear or GitHub
/**
 * HEY-244: a slot wait over 30 minutes raises the run that HOLDS the slot, with whether it is finished, running or parked, and who waits. The signal is a `long-wait` item of `needs_attention`, keyed to the holder.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { attentionItems } from "../../mcp/needs-attention.ts";
import { healthOf, queueOf } from "../../mcp/board/board-cases.test.support.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { Holder, Waiting } from "../../suite-slots/suite-slot-record.types.ts";
import { loadSignals } from "../board-signals/store.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { LONG_WAIT_MS, slotWaitSignals, syncSuiteSlotWaits } from "./sweep.ts";

const NOW = Date.parse("2026-12-21T12:40:00Z");
const MINUTE = 60_000;
const waiter = (ticket: string | null, minutes: number, pid = 100): Waiting => ({ pid, began: NOW - minutes * MINUTE, startTime: "1", label: `${ticket === null ? "no ticket" : `ticket ${ticket}`} · check:changed (/w/${ticket ?? "x"})` });
const holder = (slot: number, ticket: string | null, pid = 900 + slot): Holder => ({ slot, pid, since: NOW - 600 * MINUTE, label: `${ticket === null ? "no ticket" : `ticket ${ticket}`} · check:changed (/w/${ticket ?? "x"})` });
const entry = (key: string, over: Record<string, unknown> = {}): Entry => ({ ticket: { key }, phase: "running", ...over }) as unknown as Entry;
const signals = (over: Partial<Parameters<typeof slotWaitSignals>[0]>) => slotWaitSignals({ waiters: [], holders: [], entries: [], now: NOW, ...over });

test("a wait of 30 minutes gives no item, and one of 31 gives one", () => {
  const holders = [holder(0, "HEY-227")];
  assert.deepEqual(signals({ waiters: [waiter("HEY-235", LONG_WAIT_MS / MINUTE)], holders, entries: [entry("HEY-227")] }), []);
  assert.equal(signals({ waiters: [waiter("HEY-235", LONG_WAIT_MS / MINUTE + 1)], holders, entries: [entry("HEY-227")] }).length, 1);
});

test("a finished holder is named first, with its slot, its command and each waiter over 30 minutes; the item is keyed to the holder", () => {
  const found = signals({ waiters: [waiter("HEY-235", 34, 1), waiter("HEY-239", 31, 2), waiter("HEY-238", 5, 3)], holders: [holder(0, "HEY-227"), holder(1, "HEY-244")],
    entries: [entry("HEY-227", { phase: "finished" }), entry("HEY-244")] });
  assert.deepEqual(found.map(({ kind, key, reason }) => [kind, key, reason]), [
    ["long-wait", "HEY-227", "HEY-227 is finished but still holds suite slot 0 (check:changed); HEY-235 has waited 34 min for a slot, HEY-239 31 min"],
    ["long-wait", "HEY-244", "HEY-244 is running and holds suite slot 1 (check:changed); HEY-235 has waited 34 min for a slot, HEY-239 31 min"],
  ]);
  assert.match(found[0].act, /the board ends a finished run's processes within a few minutes; if this item stays, read the board's log/);
  assert.match(found[1].act, /pane\(key: "HEY-244"\)/);
});

test("a holder that is parked for a person, and one that is not on the board, are told apart: the first parked, the second finished", () => {
  const parked = entry("HEY-1", { working: { kind: "working", reason: "ask", waiting: true, waits: [{ kind: "session", session: "x" }] } });
  const found = signals({ waiters: [waiter("HEY-235", 40)], holders: [holder(0, "HEY-1"), holder(1, "HEY-2")], entries: [parked] });
  assert.deepEqual(found.map(({ key, reason }) => [key, reason.split(";", 1)[0]]), [
    ["HEY-1", "HEY-1 is parked but still holds suite slot 0 (check:changed)"],
    ["HEY-2", "HEY-2 is finished but still holds suite slot 1 (check:changed)"],
  ]);
  assert.match(found[0].act, /answer HEY-1's run or dismiss it/);
});

test("one run that holds both slots is one item", () => {
  const found = signals({ waiters: [waiter("HEY-235", 40)], holders: [holder(0, "HEY-227"), holder(1, "HEY-227")], entries: [entry("HEY-227", { phase: "finished" })] });
  assert.deepEqual(found.map(({ reason }) => reason.split(";", 1)[0]), ["HEY-227 is finished but still holds suite slots 0 and 1 (check:changed)"]);
});

test("a holder with no ticket has no key, and the reason gives its pid", () => {
  const [found] = signals({ waiters: [waiter(null, 45, 77)], holders: [holder(0, null, 4242)] });
  assert.equal(found.key, null);
  assert.equal(found.reason, "a process outside the board (pid 4242) holds suite slot 0 (check:changed); pid 77 has waited 45 min for a slot");
});

test("no holder, no item: a slot that is not locked is not a holder", () => {
  assert.deepEqual(signals({ waiters: [waiter("HEY-235", 90)], holders: [] }), []);
});

test("the sweep writes the items, goes on listing them while the wait lasts, and drops them when it is over; needs_attention lists one keyed to the holder", () => {
  const stateDirectory = temporaryDirectory("slot-waits-");
  const entries = [entry("HEY-227", { phase: "finished" })];
  let waiting: Waiting[] = [waiter("HEY-235", 90)];
  const context = { settings: { stateDir: stateDirectory }, store: { get: () => ({ entries }) }, now: () => NOW } as unknown as PoolContext;
  const reads = { waiters: () => waiting, holders: () => [holder(0, "HEY-227")] };
  syncSuiteSlotWaits(context, reads);
  const written = loadSignals(stateDirectory);
  assert.deepEqual(written.map(({ kind, key }) => [kind, key]), [["long-wait", "HEY-227"]]);
  const items = attentionItems({ asks: [], queue: queueOf([]), health: healthOf({}), signals: written }, NOW);
  assert.deepEqual(items.map(({ kind, key, lane }) => [kind, key, lane]), [["long-wait", "HEY-227", "watching"]]);
  waiting = [];
  syncSuiteSlotWaits(context, reads);
  assert.deepEqual(loadSignals(stateDirectory), []);
});
