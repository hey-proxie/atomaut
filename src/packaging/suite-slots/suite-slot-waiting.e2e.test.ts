/**
 * A RUN THAT WAITS FOR A SLOT STARTS NO PROGRAM WHILE BOTH ARE HELD (HEY-506): a host that is already full must not be given a program a slot on every look. Each case
 * counts the calls of `flock` through one that notes them, over a private slot directory.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { holdSuiteSlot } from "../../suite-slots/suite-slot-hold-program.ts";
import { lockedSlots, lockFileOf } from "../../suite-slots/suite-slot-record.ts";
import { runUnderSlot, SLOT_DIR_ENV } from "../../suite-slots/suite-slots-program.ts";
import { environment, freshIn, killAll, until } from "../slot-ceiling/slot-ceiling.test.support.ts";
import type { FullHost } from "./suite-slot-waiting.test.types.ts";

/** How many times a waiting run looks before a slot is freed for it. */
const LOOKS = 5;

const scratch = temporaryDirectoryForFile("suite-waiting-");
const fresh = freshIn(scratch);
const started: ChildProcess[] = [];
after(() => killAll(started, scratch));

/** Both slots of a private directory held as a slot's own holder holds one, the `flock` that took the lock ended, and a `flock` first on the `PATH` of `env` that notes each call of it. */
async function fullHost(): Promise<FullHost> {
  const directory = fresh("slots");
  const tools = fresh("tools");
  const noted = join(tools, "calls");
  writeFileSync(noted, "");
  const real = spawnSync("/bin/sh", ["-c", "command -v flock"], { encoding: "utf8" }).stdout.trim();
  writeFileSync(join(tools, "flock"), `#!/bin/sh\necho call >> '${noted}'\nexec '${real}' "$@"\n`);
  chmodSync(join(tools, "flock"), 0o755);
  const lockers = [0, 1].map((index) => spawn("sh", ["-c", `exec 9>>"$0"; '${real}' 9 && exec sleep 60`, lockFileOf(directory, index)], { stdio: "ignore" }));
  started.push(...lockers);
  await until("both slots to be locked", () => lockedSlots(directory, [0, 1]) === 2);
  const environment_ = { ...environment(directory), PATH: `${tools}:${process.env.PATH}` };
  return { directory, env: environment_, calls: () => readFileSync(noted, "utf8").split("\n").filter(Boolean).length, free: () => void lockers[0]!.kill("SIGKILL") };
}

test("a command that waits for a slot starts one program to take it, however often it looked", async () => {
  const host = await fullHost();
  let looks = 0;
  const sleep = async (): Promise<void> => {
    looks += 1;
    if (looks === LOOKS) host.free();
    await new Promise((done) => setTimeout(done, 20));
  };
  assert.equal(await runUnderSlot({ command: "true", env: host.env, dir: host.directory, sleep, write: () => {}, output: "ignore" }), 0);
  assert.ok(looks >= LOOKS);
  assert.equal(host.calls(), 1);
});

test("a suite that waits for a slot starts one program to take it, however often it looked", async () => {
  const host = await fullHost();
  const environment_: Record<string, string | undefined> = { ...host.env, [SLOT_DIR_ENV]: host.directory };
  const waiting = (): void => void setTimeout(host.free, 200);
  await holdSuiteSlot({ label: "waits", env: environment_, dir: host.directory, pollMs: 20, write: (text) => { if (text.includes("waiting for one")) waiting(); } });
  assert.equal(host.calls(), 1);
});
