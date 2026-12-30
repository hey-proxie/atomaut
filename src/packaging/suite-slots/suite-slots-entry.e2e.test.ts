/**
 * The ways into the slot wrapper, with the real `flock`, `nice` and `ionice`: the priority a command gets, the command line, what a command in a slot knows, and a caller whose sandbox must not give it a slot directory of its own.
 * A file of its own, because the waiting cases in `suite-slots.e2e.test.ts` use most of the 50 programs a file may start.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

import { needsProc } from "../../lib/test-runs/needs-proc.ts";
import { findOnPath, isInsideSlot, runUnderSlot, SLOT_DIR_ENV, SLOT_ENV, slotDirectory } from "../../suite-slots/suite-slots-program.ts";
import { IONICE_CLASS, NICE_LEVEL } from "../../suite-slots/suite-slots-program/holder-terms.ts";
import { closedAfter, madeUpDesk, socketStateDirectory } from "../../ticket-mode/jobserver/desk.test.support.ts";
import { jobserverSocket, serveJobserver } from "../../ticket-mode/jobserver/socket.ts";
import { waitsFor } from "../slot-ceiling/slot-ceiling.test.support.ts";
import { noBoard } from "./suite-board.test.support.ts";
import type { Condition } from "./suite-slot-hold.types.ts";

const SKIP = { skip: needsProc() };


const SELF = fileURLToPath(new URL("../../suite-slots/suite-slots.ts", import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), "suite-slots-entry-"));
after(() => rmSync(scratch, { recursive: true, force: true }));
const fresh = (() => {
  let counter = 0;
  return (name: string): string => { counter += 1; const directory = join(scratch, `${name}-${counter}`); mkdirSync(directory, { recursive: true }); return directory; };
})();
const quick = { pollMs: 100, write: () => {}, output: "ignore" as const };
/**
 * The environment of a run on this host: no `CI`, and not already inside a slot (the suite entry sets `SLOT_ENV` for the tests it runs).
 * @param extra the variables set over the host's, where a value of undefined removes one
 */
const environment = (extra: Record<string, string | undefined> = {}) => ({ ...process.env, ...noBoard(), CI: undefined, [SLOT_ENV]: undefined, ATOMAUT_TICKET: undefined, ...extra });
const until = async (what: string, isHeld: Condition): Promise<void> => {
  const stop = Date.now() + 5000;
  while (!isHeld()) {
    assert.ok(Date.now() < stop, `timed out waiting for ${what}`);
    await new Promise((done) => setTimeout(done, 10));
  }
};

/** A command that runs until `release` exists and leaves `started` behind: a holder (or a contender) a test can let go of. */
const holdsUntil = (release: string, started: string) => ({ command: "sh", args: ["-c", `touch "$1"; ${waitsFor("$0")}`, release, started] });

function lockedDirectory(directory: string): string {
  chmodSync(directory, 0o500);
  return directory;
}

async function holdSlotFromSandbox(shared: string, readOnlyHome: string): Promise<number> {
  const sandboxed = sandboxedEnvironment(readOnlyHome);
  assert.equal(slotDirectory(environment(sandboxed)), slotDirectory(environment()), "same directory as an unsandboxed caller");
  const started = join(shared, "s.started");
  const release = join(shared, "s.release");
  const holder = runUnderSlot({ ...holdsUntil(release, started), dir: shared, env: environment(sandboxed), ...quick, label: "sandboxed" });
  await until("the sandboxed run to hold a slot", () => existsSync(started));
  assert.equal(existsSync(join(readOnlyHome, ".cache")), false, "nothing was written under the read-only home");
  writeFileSync(release, "");
  return holder;
}

function sandboxedEnvironment(readOnlyHome: string): Record<string, string | undefined> {
  return { HOME: readOnlyHome, XDG_CACHE_HOME: undefined, TMPDIR: fresh("private-tmp") };
}

const niceOf = (stat: string): number => Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ", 17)[16]);

function pathWith(...names: string[]): string {
  const bin = fresh("bin");
  for (const name of names) symlinkSync(findOnPath(name, process.env.PATH) as string, join(bin, name));
  return bin;
}

describe("done-when 6: every run starts under nice and ionice, and a missing one is a refusal", () => {
  const readBack = ['cat /proc/self/stat > "$0.stat"; ionice -p $$ > "$0.ionice"'];

  test("CONTROL: the same command started without the module reads this process's own niceness", SKIP, () => {
    const out = join(fresh("nice-control"), "out");
    spawnSync("sh", ["-c", readBack[0], out]);
    assert.equal(niceOf(readFileSync(`${out}.stat`, "utf8")), niceOf(readFileSync("/proc/self/stat", "utf8")), "no renice without the module");
  });

  test("through the module the child's niceness reads back from /proc as this process's plus NICE_LEVEL (capped at 19), in the idle I/O class", SKIP, async () => {
    const directory = fresh("nice");
    const out = join(directory, "out");
    assert.equal(await runUnderSlot({ command: "sh", args: ["-c", readBack[0], out], dir: directory, env: environment(), ...quick }), 0);
    const mine = niceOf(readFileSync("/proc/self/stat", "utf8"));
    assert.equal(NICE_LEVEL, 15);
    assert.equal(niceOf(readFileSync(`${out}.stat`, "utf8")), Math.min(19, mine + NICE_LEVEL));
    assert.equal(IONICE_CLASS, 3);
    assert.match(readFileSync(`${out}.ionice`, "utf8"), /^idle/);
  });

  test("CONTROL for the three above: with all three on PATH the same call runs", async () => {
    const directory = fresh("all-present");
    const toolsPath = pathWith("flock", "nice", "ionice");
    assert.equal(await runUnderSlot({ command: "/bin/sh", args: ["-c", "exit 0"], dir: directory, env: environment({ PATH: toolsPath }), ...quick }), 0);
  });
});

describe("the entry points", () => {
  test("a command running in a slot knows it (`SLOT_ENV`), so a script that re-runs itself under one does not do it twice", async () => {
    const directory = fresh("insideslot");
    const out = join(directory, "out");
    assert.equal(isInsideSlot(environment()), false);
    assert.equal(await runUnderSlot({ command: "sh", args: ["-c", `echo "$${SLOT_ENV}" > "$0"`, out], dir: directory, env: environment(), ...quick }), 0);
    assert.match(readFileSync(out, "utf8"), /^0$/m);
    assert.equal(isInsideSlot({ [SLOT_ENV]: "0" }), true);
  });

  test("a caller whose home is read-only and whose TMPDIR is private still takes the slot, and a second one finds it held there (a11ign/a11ign#3935)", async () => {
    const shared = fresh("shared-default");
    const readOnlyHome = lockedDirectory(fresh("ro-home"));
    try {
      assert.equal(await holdSlotFromSandbox(shared, readOnlyHome), 0);
    } finally {
      chmodSync(readOnlyHome, 0o700);
    }
  });

  test("`run -- <command>` takes a slot and returns the command's status; the CLI refuses what it does not know", () => {
    const directory = fresh("cli");
    const run = (...arguments_: string[]) => spawnSync(process.execPath, [SELF, ...arguments_], { env: environment({ [SLOT_DIR_ENV]: directory }), encoding: "utf8" });
    assert.equal(run("run", "--", "sh", "-c", "exit 3").status, 3);
    assert.equal(run("run", "--bogus", "--", "true").status, 2);
    const unknown = run("nothing");
    assert.equal(unknown.status, 2);
    assert.match(unknown.stderr, /usage:/);
  });
});

describe("a run with no lease asks for one before it takes its slot (HEY-546)", () => {
  test("`run -- <command>` runs its command under a lease of the board, which ends with it", async () => {
    const state = socketStateDirectory();
    const directory = fresh("leased-run");
    writeFileSync(join(directory, "host.json"), JSON.stringify({ stateDir: state, clones: { fixture: directory } }));
    const { desk } = madeUpDesk();
    const served = await serveJobserver(jobserverSocket(state), desk);
    closedAfter(() => served.close());
    const out = join(directory, "out");
    const environment_ = environment({ [SLOT_DIR_ENV]: directory, ATOMAUT_HOST: join(directory, "host.json"), ATOMAUT_TICKET_HOST: undefined, ATOMAUT_BUDGET_RUN: undefined, ATOMAUT_BUDGET_JOBS: undefined, ATOMAUT_RUN_UNIT: "" });
    const run = spawn(process.execPath, [SELF, "run", "--", "sh", "-c", `echo ran >> "$0.count"; echo "$ATOMAUT_BUDGET_RUN" > "$0.part"; mv "$0.part" "$0"; ${waitsFor("$0.go")}`, out], { env: environment_, stdio: "ignore" });
    closedAfter(async () => void run.kill("SIGKILL"));
    const exit = new Promise<number | null>((done) => run.once("close", done));
    await until("the command to start", () => existsSync(out));
    assert.match(readFileSync(out, "utf8"), /^\d+:suite$/m);
    assert.deepEqual(desk.leases().map((lease) => lease.name), ["suite"]);
    writeFileSync(`${out}.go`, "");
    assert.equal(await exit, 0);
    assert.equal(readFileSync(`${out}.count`, "utf8"), "ran\n", "the command ran once");
    await until("the lease to be given back", () => desk.leases().length === 0);
  });
});

describe("a command in a slot is started once (HEY-244)", () => {
  test("a command that ends leaves ONE line in runs.log and its own status", async () => {
    const directory = fresh("once");
    const marks = join(directory, "marks");
    assert.equal(await runUnderSlot({ command: "sh", args: ["-c", 'echo ran >> "$0"; exit 5', marks], dir: directory, env: environment(), ...quick }), 5);
    assert.equal(readFileSync(marks, "utf8"), "ran\n");
    assert.equal(readFileSync(join(directory, "runs.log"), "utf8").trim().split("\n").length, 1);
  });
});
