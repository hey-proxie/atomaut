// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the board is a fake in memory; nothing is run and no network is reached
/** HEY-284: board_status lists the queued short runs, and why each waits */
import assert from "node:assert/strict";
import { test } from "node:test";
import { testEach } from "../lib/test-each.ts";
import type { HostRead } from "../ticket-mode/board-routes/host-route.types.ts";
import type { ShortRunTurn } from "../ticket-mode/short-run-turn/turn.ts";
import { healthOf, MINUTE, NOW, queueOf } from "./board-cases.test.support.ts";
import type { QueueRead } from "./board-reads.ts";
import { fakeBoard } from "./fake-board.test.support.ts";
import { readTools } from "./read-tools.ts";

const run = (named: Pick<ShortRunTurn, "kind" | "name" | "id">, ago: number, key?: string): ShortRunTurn =>
  ({ ...named, ...(key === undefined ? {} : { key }), queuedAt: NOW - ago * MINUTE, by: "board", hold: null, due: ago >= 5 });

const WRITER = run({ kind: "writer", name: "the writer run wmxyz2cjs-2", id: "wmxyz2cjs-2" }, 26, "HEY-279");
const CHECK = run({ kind: "check", name: "the verifier run cmxyzpuoa0", id: "cmxyzpuoa0" }, 25, "HEY-279");
const DECIDER = run({ kind: "decide", name: "the deciding agent's round of HEY-290", id: "HEY-290" }, 6, "HEY-290");
const FRESH = run({ kind: "writer", name: "the writer run w9", id: "w9" }, 2);

/** The lines `board_status` answers under its short-run heading, for a board with `freeSlots` free, the queue as `queue` changes it and the host's waits `held`. */
async function shortRunLines({ freeSlots = 0, queue = {}, held = [] }: Readonly<{ freeSlots?: number; queue?: Partial<QueueRead>; held?: readonly Readonly<{ run: string; reason: string }>[] }> = {}): Promise<string[]> {
  const host = { load: [1, 1, 1], cores: 16, services: [], update: { kind: "status", status: { checkedAt: new Date(NOW).toISOString(), channel: "release", installed: "v0.1.0", latest: "v0.1.0" } }, pressure: { held, frozen: [], unavailable: "no sample" } } as unknown as HostRead;
  const board = fakeBoard({ "GET /api/queue": queueOf([], { shortRuns: [WRITER, CHECK, DECIDER, FRESH], ...queue }), "GET /api/config": { choice: { model: "sonnet", effort: "high" } },
    "GET /api/health": healthOf({ freeSlots }), "GET /api/host": host, "GET /api/board-signals": { at: NOW, signals: [] } });
  const { text } = await readTools({ board, now: () => NOW }).find(({ name }) => name === "board_status")!.call({});
  const lines = text.split("\n");
  const from = lines.indexOf("Short runs queued, and why each waits:");
  return from === -1 ? [] : lines.slice(from + 1).filter((line) => line.startsWith("  the "));
}

test("HEY-284: board_status lists a queued writer, check run and deciding round, and why each waits", async () => {
  assert.deepEqual(await shortRunLines(), [
    "  the writer run wmxyz2cjs-2: queued 26 min ago for HEY-279; next for a free slot",
    "  the verifier run cmxyzpuoa0: queued 25 min ago for HEY-279; 1 short run goes before it for a free slot",
    "  the deciding agent's round of HEY-290: queued 6 min ago; 2 short runs go before it for a free slot",
    "  the writer run w9: queued 2 min ago; no slot is free, and ready ticket runs may go first until it has waited 5 minutes",
  ]);
});

testEach("HEY-284: board_status gives a short run the first reason that applies", [
  { name: "what holds it", read: { queue: { shortRuns: [{ ...CHECK, hold: "the board is paused" }] }, held: [{ run: CHECK.name, reason: "waits for memory" }] }, reason: "the board is paused" },
  { name: "a failing preflight, for a deciding round", read: { freeSlots: 1, queue: { shortRuns: [DECIDER], held: { name: "login", reason: "EXPIRED" } } }, reason: "the host's preflight login does not pass (EXPIRED)" },
  { name: "no room on the host, by its name", read: { queue: { shortRuns: [WRITER] }, held: [{ run: WRITER.name, reason: "waits for memory: needs about 1.5 GB" }] }, reason: "waits for memory: needs about 1.5 GB" },
  { name: "no room on the host, for a deciding round by its ticket", read: { queue: { shortRuns: [DECIDER] }, held: [{ run: "HEY-290", reason: "waits for CPU: needs 1 core" }] }, reason: "waits for CPU: needs 1 core" },
  { name: "a free slot", read: { freeSlots: 1, queue: { shortRuns: [WRITER] } }, reason: "waits for the board's next pass" },
], async ({ read, reason }) => {
  const [line] = await shortRunLines(read);
  assert.ok(line.endsWith(`; ${reason}`), line);
});

test("HEY-284: a board too old to send shortRuns, or with none queued, shows no list", async () => {
  assert.deepEqual(await shortRunLines({ queue: { shortRuns: undefined } }), []);
  assert.deepEqual(await shortRunLines({ queue: { shortRuns: [] } }), []);
});
