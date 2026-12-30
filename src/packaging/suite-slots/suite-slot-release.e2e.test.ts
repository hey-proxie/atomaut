/**
 * HEY-505: a slot held in this process is given up without waiting for a holder that has ended, and a wait for one is recorded. Each case uses a private slot directory, never the host's.
 * It is a file of its own, because every take and every poll of a wait starts programs and a file may start 50.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { assertSlotsFreed } from "../../suite-slots/slots-freed.test.support.ts";
import { holdSuiteSlot } from "../../suite-slots/suite-slot-hold-program.ts";
import { HOLDER_NAME, WAITING_PREFIX, WAITS_LOG } from "../../suite-slots/suite-slot-record/slot-folder.ts";
import { SLOT_DIR_ENV, SLOT_ENV } from "../../suite-slots/suite-slots-program.ts";
import { noBoard, servedBoard } from "./suite-board.test.support.ts";
import type { Condition } from "./suite-slot-hold.types.ts";

const POLL_MS = 500;
const LIMIT_MS = 10_000;

/** The environment of a run that is in no slot and on no runner, and shares the slot directory `directory`. */
const environment = (directory: string): NodeJS.ProcessEnv => ({ ...process.env, ...noBoard(), CI: undefined, [SLOT_ENV]: undefined, [SLOT_DIR_ENV]: directory });

/** Wait until `isSatisfied`, and fail naming `what` after ten seconds. */
async function until(what: string, isSatisfied: Condition): Promise<void> {
  const stop = Date.now() + LIMIT_MS;
  while (!isSatisfied()) {
    assert.ok(Date.now() < stop, `timed out waiting for ${what}`);
    await new Promise((done) => setTimeout(done, 10));
  }
}

/** Whether the process `pid` is a shell that holds a slot for this process. */
const isMyHolder = (pid: string): boolean =>
  procText(pid, "cmdline").split("\0", 4)[3] === HOLDER_NAME && procText(pid, "status").includes(`\nPPid:\t${process.pid}\n`);

/** The text of `file` that `/proc` has for `pid`, empty for a process that has ended or is another user's. */
function procText(pid: string, file: string): string {
  try {
    return readFileSync(`/proc/${pid}/${file}`, "utf8");
  } catch {
    return "";
  }
}

const skip = process.platform !== "linux" && "suite slots are taken on Linux only";

test("HEY-505: a slot whose holder has already ended is given up without waiting for it", { skip }, async () => {
  const directory = temporaryDirectory("suite-slot-release-");
  const release = await holdSuiteSlot({ label: "own", env: environment(directory) });
  const holder = readdirSync("/proc").find(isMyHolder);
  assert.ok(holder, "CONTROL: this process has a holder");
  process.kill(Number(holder), "SIGKILL");
  await until("the holder to be reaped", () => procText(holder, "stat") === "");
  const given = { up: false };
  void release().then(() => { given.up = true; });
  await until("the slot to be given up", () => given.up);
  await assertSlotsFreed(directory, [0, 1]);
});

test("HEY-505: a run that had to wait for a slot is recorded in the waits log", { skip }, async () => {
  const directory = temporaryDirectory("suite-slot-release-");
  const board = await servedBoard();
  const take = (label: string) => holdSuiteSlot({ label, env: { ...environment(directory), ...board.env }, pollMs: POLL_MS, write: () => {} });
  const held = [await take("first"), await take("second")];
  board.block();
  const third = take("third");
  await until("the third to say it waits", () => readdirSync(directory).some((name) => name.startsWith(WAITING_PREFIX)));
  board.open();
  const release = await third;
  assert.match(readFileSync(join(directory, WAITS_LOG), "utf8"), /third\n$/);
  await release();
  for (const each of held) await each();
  await board.close();
});
