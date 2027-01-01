/**
 * A caller that gives up while the board thread is held is said in the board's log (HEY-660): the recorded times do not hold that read.
 */
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtempDisposable } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { BOARD_KEY, HOLD_LOG } from "../../../scripts/loop/loop-load-stand-ins.ts";
import { startThrowawayInstance } from "../../../scripts/loop-load-program/instance.ts";
import { waitFor } from "../../../scripts/loop-load-program/wait.ts";

test("HEY-660: a forwarded read whose caller leaves while the board thread is held is said in the board's log", { skip: process.platform !== "linux" }, async () => {
  await using folder = await mkdtempDisposable(join(tmpdir(), "late-read-"));
  const board = await startThrowawayInstance(folder.path, { quiet: true, passes: "asked", holdsBoardThread: true });
  await using running = { board, [Symbol.asyncDispose]: board.stop };
  await waitFor("the board having started and settled", () => running.board.hasSettled("started"));
  board.holdBoardThread();
  await waitFor("the board thread being held", () => existsSync(join(folder.path, HOLD_LOG)));
  await assert.rejects(fetch(`http://127.0.0.1:${board.port}/api/host`, { headers: { "x-ticket-token": BOARD_KEY }, signal: AbortSignal.timeout(300) }));
  await waitFor("the board saying the caller left", () => /the forwarded read of \/api\/host was left by its caller after \d+ ms/.test(board.output()));
  board.releaseGh();
});
