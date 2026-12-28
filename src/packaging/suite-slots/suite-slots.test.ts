/**
 * What the slot wrapper DECIDES: how often a waiter speaks, what is recorded of a wait, what is refused and where the slots are. `start` stands in for the shells, with locks held in this process, and
 * the files are real ones in a temp directory. That the default `start` is the real shell and the lock the kernel's is held by `suite-slots.e2e.test.ts`.
 */
import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";

import type { Start } from "../../suite-slots/hold-ceiling.types.ts";
import { labelWithTicket } from "../../suite-slots/suite-slot-record.ts";
import { CONFLICT_EXIT, findOnPath, runUnderSlot, SLOT_COUNT, SLOT_DIR_ENV, SLOT_ENV, slotDirectory, SuiteSlotRefusal, WAIT_REPORT_MS, WAITS_LOG } from "../../suite-slots/suite-slots-program.ts";
import type { Condition } from "./suite-slot-hold.types.ts";
import type { FakeHolder } from "./suite-slots.types.ts";

const scratch = mkdtempSync(join(tmpdir(), "suite-slots-"));
after(() => rmSync(scratch, { recursive: true, force: true }));
const fresh = (() => {
  let counter = 0;
  return (name: string): string => { counter += 1; const directory = join(scratch, `${name}-${counter}`); mkdirSync(directory, { recursive: true }); return directory; };
})();
const quick = { pollMs: 15, write: () => {}, output: "ignore" as const };
/**
 * The environment of a run on this host: no `CI`, and not already inside a slot (the suite entry sets `SLOT_ENV` for the tests it runs).
 * @param extra the variables set over the host's, where a value of undefined removes one
 */
const environment = (extra: Record<string, string | undefined> = {}) => ({ ...process.env, CI: undefined, [SLOT_ENV]: undefined, ATOMAUT_TICKET: undefined, ...extra });
const until = async (what: string, isHeld: Condition): Promise<void> => {
  const stop = Date.now() + 5000;
  while (!isHeld()) {
    assert.ok(Date.now() < stop, `timed out waiting for ${what}`);
    await new Promise((done) => setTimeout(done, 10));
  }
};

/** A process id no Linux gives (the largest is 2^22), so that nothing a case does reaches a live process. */
const NO_PID = 2 ** 23;
/** Where the holder's `$0`, its lock file and its command sit in the shell's arguments. */
const ARGV = { name: 2, lockFile: 3, command: 11 };

/**
 * Holds one slot of `directory` on `host`, and resolves once it is held.
 * @param host the fake host the slot is taken on
 * @param directory the slot directory the holder takes a slot in
 * @param name the label of the holder, and the command it is released by
 */
async function hold(host: ReturnType<typeof fakeHost>, directory: string, name: string) {
  const tries = host.started.length;
  const done = runUnderSlot({ command: name, dir: directory, env: environment(), ...quick, start: host.start, label: name });
  await until(`${name} to hold a slot`, () => host.started.slice(tries).includes("suite-slot-watch"));
  return { done, release: () => host.release(name), name };
}

/**
 * A host with two slots and no shell: `start` gives the lock of a slot to the first that asks, a command called `true` ends at once, and another runs until `release` of its name.
 */
function fakeHost() {
  const holders = new Map<string, FakeHolder>();
  const started: string[] = [];
  const release = (command: string): void => {
    const [lockFile, holder] = [...holders].find(([, one]) => one.command === command) as [string, FakeHolder];
    holders.delete(lockFile);
    holder.close(0);
  };
  const take = (shell: ReturnType<typeof fakeShell>, argv: readonly string[]): void => {
    const [lockFile, command] = [argv[ARGV.lockFile], argv[ARGV.command]];
    if (holders.has(lockFile)) return void shell.close(CONFLICT_EXIT);
    holders.set(lockFile, { command, close: shell.close });
    shell.held();
    if (command === "true") queueMicrotask(() => release(command));
  };
  const start: Start = (_sh, argv) => {
    const shell = fakeShell();
    started.push(argv[ARGV.name]);
    if (argv[ARGV.name] === "suite-slot") queueMicrotask(() => take(shell, argv));
    return shell.shell as unknown as ChildProcess;
  };
  return { start, release, started };
}

/** A shell that never started, heard as a `ChildProcess` is: the holder says `held` on its fourth pipe and ends with `close`. */
function fakeShell() {
  const shell = Object.assign(new EventEmitter(), { pid: NO_PID, stdio: [null, null, null, new EventEmitter()] as const, kill: () => true, unref: () => {} });
  return { shell, held: () => shell.stdio[3].emit("data", "held"), close: (code: number) => shell.emit("close", code, null) };
}

describe("done-when 4: the third contender waits for a slot (2 slots, the control first)", () => {
  test("the slot count is 2, read from the one constant", () => assert.equal(SLOT_COUNT, 2));

  test("`start` is what starts the holder of a slot and the watcher behind it", async () => {
    const host = fakeHost();
    assert.equal(await runUnderSlot({ command: "true", dir: fresh("started"), env: environment(), ...quick, start: host.start }), 0);
    assert.deepEqual(host.started, ["suite-slot", "suite-slot-watch"]);
  });
});

describe("done-when 3: a queued run says it is queued, now and every minute", () => {
  test("the message is printed at the start and then once per `WAIT_REPORT_MS`, with the wait so far", async () => {
    const directory = fresh("cadence");
    const host = fakeHost();
    const [holderA, holderB] = [await hold(host, directory, "a"), await hold(host, directory, "b")];
    let clock = 0;
    const messages: string[] = [];
    const sleeps: number[] = [];
    const sleep = async (ms: number) => {
      sleeps.push(ms);
      clock += 20_000;
      if (!(clock > 150_000)) {
        return;
      }

      holderA.release(); await holderA.done;
    };
    const third = runUnderSlot({ start: host.start, command: "true", dir: directory, env: environment(), ...quick, now: () => clock, sleep, write: (text) => { messages.push(text); } });
    assert.equal(await third, 0);
    assert.equal(WAIT_REPORT_MS, 60_000);
    assert.equal(messages.length, 3, `at 0 s, 60 s and 120 s: ${JSON.stringify(messages.map((text) => text.split("\n", 1)[0]))}`);
    for (const [index, wait] of [[0, "0m00s"], [1, "1m00s"], [2, "2m00s"]] as const) assert.match(messages[index], new RegExp(`waited ${wait}`));
    holderB.release();
    await Promise.all([holderA.done, holderB.done]);
  });
});

const waits = (directory: string): string[][] => existsSync(join(directory, WAITS_LOG))
  ? readFileSync(join(directory, WAITS_LOG), "utf8").split("\n").filter(Boolean).map((line) => line.split("\t"))
  : [];

function pathWith(...names: string[]): string {
  const bin = fresh("bin");
  for (const name of names) symlinkSync(findOnPath(name, process.env.PATH) as string, join(bin, name));
  return bin;
}

describe("a11ign/a11ign#3664: a run that had to wait leaves a record that outlives it (read AFTER the waiter has exited)", () => {
  test("three contenders against two slots find exactly ONE wait record, naming the third: when, who, where, how long, which slot", async () => {
    const directory = fresh("waits-three");
    const host = fakeHost();
    const [holderA, holderB] = [await hold(host, directory, "a"), await hold(host, directory, "b")];
    assert.deepEqual(waits(directory), [], "the two that took a free slot waited for nothing and recorded nothing");
    let clock = 1_000_000;
    const messages: string[] = [];
    const third = runUnderSlot({ start: host.start, command: "true", dir: directory, cwd: scratch, label: "third", env: environment(), ...quick, now: () => clock, write: (text) => { messages.push(text); },
      sleep: async () => { clock += 5000; if (!(clock >= 1_015_000)) {
        return;
      }

      holderA.release(); await holderA.done; } });
    assert.equal(await third, 0);
    const [record, ...others] = waits(directory);
    assert.deepEqual(others, [], "ONE record: the third waited, the other two did not");
    const [at, pid, cwd, waited, slot, label] = record;
    assert.equal(at, new Date(clock).toISOString());
    assert.equal(pid, String(process.pid));
    assert.equal(cwd, scratch);
    assert.equal(waited, "15000", "milliseconds from its first try to the slot it got");
    assert.match(slot, /^[01]$/);
    assert.equal(label, labelWithTicket("third", {}));
    assert.match(messages[0], /all 2 slots/, "the same wait the message told the waiter about");
    holderB.release();
    await Promise.all([holderA.done, holderB.done]);
  });

  test("CONTROL: ONE contender, and TWO contenders against two slots, wait for nothing and find no record", async () => {
    const [one, host] = [fresh("waits-one"), fakeHost()];
    assert.equal(await runUnderSlot({ start: host.start, command: "true", dir: one, env: environment(), ...quick }), 0);
    assert.deepEqual(waits(one), []);
    const two = fresh("waits-two");
    const first = await hold(host, two, "first");
    assert.equal(await runUnderSlot({ start: host.start, command: "true", dir: two, env: environment(), ...quick, label: "second" }), 0);
    first.release();
    await first.done;
    assert.deepEqual(waits(two), []);
  });

  test("a second wait appends: the first is still there, and a record that cannot be written is said, and the suite still runs", async () => {
    const directory = fresh("waits-append");
    const host = fakeHost();
    const holders = [await hold(host, directory, "a"), await hold(host, directory, "b")];
    const waiter = (label: string) => runUnderSlot({ start: host.start, command: "true", dir: directory, label, env: environment(), ...quick, write: () => {} });
    const firstWaiter = waiter("first-waiter");
    await new Promise((done) => setTimeout(done, 100));
    holders[0].release();
    await holders[0].done;
    assert.equal(await firstWaiter, 0);
    const refilled = await hold(host, directory, "c");
    const secondWaiter = waiter("second-waiter");
    await new Promise((done) => setTimeout(done, 100));
    holders[1].release();
    assert.equal(await secondWaiter, 0);
    refilled.release();
    await Promise.all([refilled.done, holders[1].done]);
    assert.deepEqual(waits(directory).map((fields) => fields[5]), [labelWithTicket("first-waiter", {}), labelWithTicket("second-waiter", {})]);

    const blocked = fresh("waits-unwritable");
    const elsewhere = fakeHost();
    const held = [await hold(elsewhere, blocked, "a"), await hold(elsewhere, blocked, "b")];
    mkdirSync(join(blocked, WAITS_LOG));
    const messages: string[] = [];
    const third = runUnderSlot({ start: elsewhere.start, command: "true", dir: blocked, env: environment(), ...quick, write: (text) => { messages.push(text); } });
    await until("the waiting message", () => messages.length > 0);
    held[0].release();
    assert.equal(await third, 0, "the suite ran although its wait could not be recorded");
    assert.ok(messages.some((text) => text.includes("could not record this wait")), JSON.stringify(messages));
    held[1].release();
    await Promise.all(held.map((one) => one.done));
  });
});

describe("done-when 6: every run starts under nice and ionice, and a missing one is a refusal", () => {
  for (const [missing, keep] of [["flock", ["nice", "ionice"]], ["ionice", ["flock", "nice"]], ["nice", ["flock", "ionice"]]] as const) {
    test(`a missing \`${missing}\` is a refusal that NAMES it, and the command never runs (no silent run at normal priority or without the limit)`, async () => {
      const directory = fresh(`missing-${missing}`);
      const ran = join(directory, "ran");
      const toolsPath = pathWith(...keep);
      await assert.rejects(runUnderSlot({ command: "sh", args: ["-c", 'touch "$0"', ran], dir: directory, env: environment({ PATH: toolsPath }), ...quick }),
        (error: Error) => error instanceof SuiteSlotRefusal && error.message.includes(`\`${missing}\``) && /NOT being run/.test(error.message));
      assert.equal(existsSync(ran), false);
    });
  }

});

describe("the entry points", () => {
  test("the default slot directory is the same under /tmp for every caller (a11ign/a11ign#3935), and `SLOT_DIR_ENV` moves it", () => {
    const uid = process.getuid?.() ?? "shared";
    const expected = `/tmp/agent-org-suite-slots-${uid}`;
    assert.equal(slotDirectory({}), expected);
    assert.equal(slotDirectory({ HOME: "/read-only/home", XDG_CACHE_HOME: "/x/cache", TMPDIR: "/tmp/private" }), expected);
    assert.equal(slotDirectory({ [SLOT_DIR_ENV]: "/y" }), "/y");
  });
});
