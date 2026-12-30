/**
 * A RUN THAT WAITS FOR A SLOT STARTS NO PROGRAM AT EACH LOOK (HEY-506): a host that is already full must not be given one a slot, look after look. The cases count the calls of
 * `flock` through one that notes them, over a private slot directory. A sandbox with a pid namespace of its own is shown no lock in `/proc/locks`: a run there starts, for each
 * held slot, one try and one `flock` that waits, and then nothing.
 */
import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { chmodSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";

import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { needsProc } from "../../lib/test-runs/needs-proc.ts";
import { holdSuiteSlot } from "../../suite-slots/suite-slot-hold-program.ts";
import { SlotLooks } from "../../suite-slots/suite-slot-looks.ts";
import { lockFileOf } from "../../suite-slots/suite-slot-record/slot-folder.ts";
import { runUnderSlot, SLOT_DIR_ENV } from "../../suite-slots/suite-slots-program.ts";
import { environment, freshIn, killAll, pause, until } from "../slot-ceiling/slot-ceiling.test.support.ts";
import { locksAreListed } from "../slot-ceiling/slot-lock.test.support.ts";
import { heldHost, servedBoard } from "./suite-board.test.support.ts";
import type { FullHost } from "./suite-slot-looks.test.types.ts";

const SKIP = { skip: needsProc() };

/** How many times a waiting run looks before a slot is freed for it. */
const LOOKS = 5;
/** A command that fails while a `flock` still waits on a slot of the folder `$0`. The brackets keep its own command line from matching. */
const NONE_WAITS = '! grep -qsa -- "no-for[k].$0/slot-" /proc/[0-9]*/cmdline';
/** The programs a whole wait to start ends with, both slots held: the take, and where no lock is shown, a try of each held slot before it. */
const SHOWN_CALLS = 1;
const UNSHOWN_CALLS = 3;

const scratch = temporaryDirectoryForFile("suite-looks-");
const fresh = freshIn(scratch);
const started: ChildProcess[] = [];
after(() => killAll(started, scratch));

/** Both slots of a private directory held, and a `flock` first on the `PATH` of `env` that notes each call of it. */
async function fullHost(): Promise<FullHost> {
  const directory = fresh("slots");
  const tools = fresh("tools");
  const noted = join(tools, "calls");
  writeFileSync(noted, "");
  const real = spawnSync("/bin/sh", ["-c", "command -v flock"], { encoding: "utf8" }).stdout.trim();
  writeFileSync(join(tools, "flock"), `#!/bin/sh\necho call >> '${noted}'\nexec '${real}' "$@"\n`);
  chmodSync(join(tools, "flock"), 0o755);
  const [first] = await Promise.all([0, 1].map((index) => holding(lockFileOf(directory, index))));
  const environment_ = { ...environment(directory), PATH: `${tools}:${process.env.PATH}` };
  return { directory, env: environment_, calls: () => readFileSync(noted, "utf8").split("\n").filter(Boolean).length, free: () => void first.kill("SIGKILL") };
}

/** A process that holds the lock of `file` as a slot's own holder does, the `flock` that took it ended. It has said that it holds it. */
async function holding(file: string): Promise<ChildProcess> {
  const locker = spawn("sh", ["-c", 'exec 9>>"$0"; flock 9 && echo held && exec sleep 60', file], { stdio: ["ignore", "pipe", "ignore"] });
  started.push(locker);
  await once(locker.stdout, "data");
  return locker;
}

const wholeWait = (directory: string): number => (locksAreListed(directory) ? SHOWN_CALLS : UNSHOWN_CALLS);

test("a command that waits to start starts no program at each look, and leaves no `flock` waiting once it has a slot", SKIP, async () => {
  const host = await fullHost();
  const held = heldHost();
  let looks = 0;
  const sleep = async (): Promise<void> => {
    looks += 1;
    assert.equal(host.calls(), 0, "nothing is started while it waits");
    if (looks === LOOKS) held.open();
    await pause(20);
  };
  assert.equal(await runUnderSlot({ command: "sh", args: ["-c", NONE_WAITS, host.directory], env: { ...host.env, ...held.env }, look: held.look, dir: host.directory, sleep, write: () => {}, output: "ignore" }), 0);
  assert.ok(looks >= LOOKS);
  assert.equal(host.calls(), wholeWait(host.directory));
});

test("a suite that waits to start starts no program at each look", SKIP, async () => {
  const host = await fullHost();
  const board = await servedBoard();
  board.block();
  const environment_: Record<string, string | undefined> = { ...host.env, ...board.env, [SLOT_DIR_ENV]: host.directory };
  const said: string[] = [];
  const holding_ = holdSuiteSlot({ label: "waits", env: environment_, dir: host.directory, pollMs: 20, write: (text) => { said.push(text); } });
  await until("the wait to be said", () => said.length > 0);
  await pause(100);
  assert.equal(host.calls(), 0, "nothing is started while it waits");
  board.open();
  const release = await holding_;
  assert.equal(host.calls(), wholeWait(host.directory));
  await release();
  await board.close();
});

test("where no lock is shown, a slot found held is tried again only once it is free, and a wait that ends leaves no `flock` waiting", SKIP, async () => {
  const directory = fresh("unshown");
  const file = lockFileOf(directory, 0);
  const locker = await holding(file);
  const looks = new SlotLooks({ directory, flock: "flock", isShownHeld: () => false });
  let tries = 0;
  const held = async (): Promise<null> => { tries += 1; return null; };
  await looks.attempt(0, held);
  await looks.attempt(0, held);
  assert.equal(tries, 1);
  await until("the waiting flock to start", () => waitersOn(file) === 1);
  looks.stop();
  await until("the waiting flock to be gone", () => waitersOn(file) === 0);
  await looks.attempt(0, held);
  locker.kill("SIGKILL");
  await until("the slot to be tried again once free", () => {
    void looks.attempt(0, held);
    return tries === 3;
  });
});

/** How many processes are a `flock` that waits on `file`. */
function waitersOn(file: string): number {
  return readdirSync("/proc").filter((pid) => commandLineOf(pid).includes(`\0--no-fork\0${file}\0true`)).length;
}

function commandLineOf(pid: string): string {
  try {
    return readFileSync(`/proc/${pid}/cmdline`, "utf8");
  } catch {
    return "";
  }
}
