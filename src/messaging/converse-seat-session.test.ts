/**
 * HEY-103: the listener's real queue types a message into the herdr session the host's seats live in, asked per order, and `org` for a project host.
 * `prompt-session.ts` reads the project's declaration when it is imported: the test runner lays a fixture host before this file loads (HEY-74).
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { SeatSessionRefusal } from "../seat/seat-session.ts";
import { realQueue } from "./converse.ts";

const scratch = mkdtempSync(join(tmpdir(), "converse-seat-session-"));
after(() => rmSync(scratch, { recursive: true, force: true }));
let nextDir = 0;

/** One live order for the working liaison through the real queue made with `seatSession`, over a herdr that records each call. */
async function liveOrder(seatSession?: () => string) {
  const queue = await realQueue(seatSession);
  nextDir += 1;
  const calls: string[][] = [];
  const run = (args: string[]) => { calls.push(args); return ""; };
  const code = queue.promptOrQueue({ run, label: "liaison", text: "stop", agents: [{ label: "liaison", status: "working" }], path: join(scratch, `run-${nextDir}`, "queue"), stance: queue.STANCE.ORDER, sender: "chairman via Telegram", sleep: () => {}, contextRoot: scratch, live: true });
  return { code, sessions: calls.map((args) => args[1]), queue };
}

test("the real queue types a live message into the session its host's seats live in, and reads the allowance there", async () => {
  const result = await liveOrder(() => "board-x");
  assert.equal(result.code, result.queue.EXIT.OK);
  assert.deepEqual(result.sessions, ["board-x", "board-x"]);
});

test("on a project host (the host this test run lays) it is `org`", async () => {
  assert.deepEqual((await liveOrder()).sessions, ["org", "org"]);
});

test("a host whose session cannot be told throws out of that one order, which `dispatch` reads as a refusal, and herdr is never called", async () => {
  const queue = await realQueue(() => { throw new SeatSessionRefusal("the host file /h cannot be read"); });
  const calls: string[][] = [];
  assert.throws(() => queue.promptOrQueue({ run: (args) => { calls.push(args); return ""; }, label: "liaison", text: "stop", agents: [{ label: "liaison", status: "working" }], path: join(scratch, "refused", "queue"), stance: queue.STANCE.ORDER, sender: null, live: true }), SeatSessionRefusal);
  assert.deepEqual(calls, []);
});
