// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the reads are built in memory; nothing is run and no network is reached
/** HEY-447: what `board_status` says of the slots */
import assert from "node:assert/strict";
import { test } from "node:test";
import { healthOf, NOW, queueOf } from "../board/board-cases.test.support.ts";
import type { ConfigRead, QueueRead } from "../board/board-reads.types.ts";
import { statusText } from "./status-text.ts";
import type { Answers } from "./status-text.types.ts";

const run = (key: string, extra: Record<string, unknown> = {}) => ({ ticket: { key, title: key }, phase: "running", ...extra });
const waiting = (key: string, extra: Record<string, unknown> = {}) => run(key, { working: { reason: "waits", at: NOW, slotFreedAt: NOW }, ...extra });
const queued = (entries: readonly unknown[], extra: Partial<QueueRead> = {}): QueueRead => queueOf(entries as never, extra);
const config = (extra: Partial<ConfigRead> = {}): ConfigRead => ({ choice: { model: "sonnet", effort: "high" }, ...extra });

const slotsSaid = (extra: Partial<ConfigRead>) => slotLines(queued([run("A11-1")]), { read: config(extra) });

/** The lines about slots for `queue`, with the given `health` and `read`, the `/api/config` answer. */
function slotLines(queue: QueueRead, { health = healthOf({}), read = config() }: Answers = {}): string[] {
  const text = statusText({ queue, config: read, health, healthFailure: null, host: null, hostFailure: "not served", signals: null }, NOW);
  return text.split("\n").filter((line) => /^(Slots|\d+ waiting run)/.test(line));
}

test("HEY-447: board_status says where the number of slots comes from for each source, and nothing for a board that does not say", () => {
  const head = "Slots: 1 of 2 used, 1 free";
  assert.deepEqual(slotsSaid({ maxSource: "queue.json", hostMax: 3 }), [`${head}. 2 is the board's own saved number (queue.json); tickets.max gives 3 and is not in force. set_max changes it`]);
  assert.deepEqual(slotsSaid({ maxSource: "queue.json", hostMax: 2 }), [`${head}. 2 is the board's own saved number (queue.json); tickets.max gives 2 too. set_max changes it`]);
  assert.deepEqual(slotsSaid({ maxSource: "host.json", hostMax: 2 }), [`${head}. 2 is tickets.max in host.json. set_max changes it`]);
  assert.deepEqual(slotsSaid({ maxSource: "built-in default", hostMax: 3 }), [`${head}. 2 is the built-in default: tickets.max is not set. set_max changes it`]);
  assert.deepEqual(slotsSaid({}), [head]);
});

test("HEY-447: board_status names the waiting runs that hold no slot, a batch once", () => {
  const queue = queued([waiting("A11-424"), waiting("A11-7", { batch: "b" }), waiting("A11-8", { batch: "b" }), run("A11-1")]);
  assert.deepEqual(slotLines(queue), ["Slots: 1 of 2 used, 1 free", "2 waiting runs hold none: A11-424, A11-7+A11-8"]);
});

test("HEY-447: a board over its maximum counts every run that holds a slot, a writer run among them", () => {
  const live = [{ run: "A11-1", phase: "running" }, { run: "A11-2", phase: "running" }, { run: "writer w1", phase: "running" }, { run: "A11-424", phase: "running" }] as const;
  const queue = queued([run("A11-1"), run("A11-2"), waiting("A11-424")], { live });
  assert.deepEqual(slotLines(queue, { health: healthOf({ freeSlots: 0 }) }), ["Slots: 3 of 2 used, 0 free", "1 waiting run holds none: A11-424"]);
});

test("HEY-447: a queued short run is not said to wait for a slot that a waiting run gave up", () => {
  const shortRuns = [{ name: "writer w1", kind: "writer", hold: null, queuedAt: NOW, due: true }] as unknown as QueueRead["shortRuns"];
  const text = statusText({ queue: queued([waiting("A11-424")], { max: 1, shortRuns }), config: config(), health: null, healthFailure: "not served", host: null, hostFailure: "not served", signals: null }, NOW);
  assert.match(text, /writer w1: queued .* waits for the board's next pass/);
});

test("HEY-447: a batch that only waits takes no slot of the board's live runs", () => {
  const live = [{ run: "A11-7+A11-8", phase: "running" }] as const;
  const queue = queued([waiting("A11-7", { batch: "b" }), waiting("A11-8", { batch: "b" })], { max: 1, live });
  assert.deepEqual(slotLines(queue), ["Slots: 0 of 1 used, 1 free", "1 waiting run holds none: A11-7+A11-8"]);
});
