/**
 * EVERY TEST RUN TAKES A SUITE SLOT, FROM ITS OWN CONFIG (HEY-55): what takes none, what is refused, what the report says and which runs hold no slot, decided in this process.
 * Each case uses a private slot directory, never the host's. The cases that need real locks held between processes are in `suite-slot-hold.e2e.test.ts`.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

import { holdSuiteSlot, main, slotReport } from "../../suite-slots/suite-slot-hold-program.ts";
import { labelWithTicket, runsOutsideSlot } from "../../suite-slots/suite-slot-record.ts";
import { HOLDER_NAME, OVERRUNS_LOG, RUNS_LOG, WAITS_LOG } from "../../suite-slots/suite-slot-record/slot-folder.ts";
import { describeSlot, SLOT_DIR_ENV, SLOT_ENV } from "../../suite-slots/suite-slots-program.ts";
import { SuiteSlotRefusal } from "../../suite-slots/suite-slots-program/refusal.ts";
import type { CaseBody, CliOutcome, FakeProcess, Restore, TextKeeper } from "./suite-slot-hold.types.ts";

const REPO = fileURLToPath(new URL("../../../", import.meta.url));
const CONFIGS = ["scripts/rstest/rstest.config.ts", "ui/rstest.config.ts"];
const scratch = mkdtempSync(join(tmpdir(), "suite-slot-hold-"));
after(() => rmSync(scratch, { recursive: true, force: true }));
const fresh = (name: string): string => mkdtempSync(join(scratch, `${name}-`));

/** Where a case's taking of a slot would fail: a `PATH` with no `flock`, so a run that does not skip is refused and starts nothing. `extra` is set over it. */
const noTools = (extra: Record<string, string> = {}): Record<string, string | undefined> => ({ PATH: fresh("empty-path"), ...extra });

/**
 * Run `work` with `list` as the first argument of this process, as `rstest list` has it.
 * @param work what runs
 */
async function asList(work: CaseBody): Promise<void> {
  const before = process.argv;
  await restoring(() => { process.argv = before; }, () => {
    process.argv = [before[0], before[1], "list"];
    return work();
  });
}

/**
 * The answer of `work`, with `restore` run when it is over however it ends.
 * @param restore what puts back what `work` changed
 * @param work what runs
 */
async function restoring<T>(restore: Restore, work: CaseBody<T>): Promise<T> {
  try {
    return await work();
  } finally {
    restore();
  }
}

describe("what takes no slot", () => {
  for (const [name, extra, listed, slot] of [
    ["a run already inside one", { [SLOT_ENV]: "0" }, false, "0"],
    ["a runner (`CI` set)", { CI: "true" }, false, "none"],
    ["`rstest list`", {}, true, "none"],
  ] as const) {
    test(`${name} proceeds with both slots held`, async () => {
      const environment = noTools(extra);
      const directory = join(fresh("skipped"), "slots");
      const said: string[] = [];
      const hold = async () => void await holdSuiteSlot({ label: "skipped", env: environment, dir: directory, platform: "linux", write: (text) => { said.push(text); } });
      await (listed ? asList(hold) : hold());
      assert.equal(environment[SLOT_ENV] ?? "none", slot);
      assert.deepEqual([said, existsSync(directory)], [[], false]);
    });
  }

  test("off Linux it says so and holds nothing", async () => {
    const said: string[] = [];
    const environment: Record<string, string | undefined> = {};
    await holdSuiteSlot({ label: "mac", env: environment, platform: "darwin", write: (text) => { said.push(text); } });
    assert.deepEqual([said.length, environment[SLOT_ENV]], [1, undefined]);
    assert.match(said[0], /not on Linux, so no host suite slot is taken/);
  });

  test("a missing tool is a refusal that names it", async () => {
    const refusal = holdSuiteSlot({ label: "no tools", env: { PATH: fresh("empty-path") }, dir: fresh("refused"), platform: "linux" });
    await assert.rejects(refusal, (error: Error) => error instanceof SuiteSlotRefusal && error.message.includes("`flock`"));
  });
});

describe("what a run that cannot take a slot is told", () => {
  test("a slot directory that cannot be made is a refusal that names it", async () => {
    const file = join(fresh("not-a-directory"), "file");
    writeFileSync(file, "");
    const refusal = holdSuiteSlot({ label: "blocked", env: { PATH: process.env.PATH }, dir: join(file, "slots"), platform: "linux" });
    await assert.rejects(refusal, (error: Error) => error instanceof SuiteSlotRefusal && error.message.includes(join(file, "slots")));
  });

  test("a holder whose process cannot be seen from here (another pid namespace) is still named by its ticket", () => {
    const directory = fresh("unseen");
    writeFileSync(join(directory, "slot-0.lock"), "999999999\t0\tticket HEY-FAR · rstest\n");
    assert.match(describeSlot(directory, 0, 61_000), /^slot 0: held, last recorded 1m01s ago for `ticket HEY-FAR · rstest` \(pid 999999999 is not visible from here\)$/);
    assert.equal(describeSlot(directory, 1, 0), "slot 1: held (no live record of by whom)");
  });

});

describe("the typecheck runs at low priority and takes no slot", () => {
  test("both `typecheck` scripts go through `suite-slot-hold.ts low`", () => {
    const script = (manifest: string): string => JSON.parse(readFileSync(join(REPO, manifest), "utf8")).scripts.typecheck;
    assert.match(script("package.json"), /^node src\/suite-slots\/suite-slot-hold\.ts low -- env NODE_OPTIONS="[^"]*" tsc --noEmit /);
    if (existsSync(join(REPO, "ui/package.json"))) assert.match(script("ui/package.json"), /^node \.\.\/src\/suite-slots\/suite-slot-hold\.ts low -- sh -c 'astro check && tsc --noEmit /);
  });
});

/**
 * The command line in this process, on the slot directory `directory`: its status and what it wrote.
 * @param directory the slot directory its environment names
 * @param commandArguments the command line's arguments
 */
async function cli(directory: string, ...commandArguments: string[]): Promise<CliOutcome> {
  const said = { stdout: "", stderr: "" };
  const restore = [keeping(process.stdout, (text) => { said.stdout += text; }), keeping(process.stderr, (text) => { said.stderr += text; }), slotDirectoryNamed(directory)];
  const status = await restoring(() => { for (const undo of restore) undo(); }, () => main(commandArguments));
  return { status, ...said };
}

/** Hand what `stream` is written to `keep`, until the answer is called. */
function keeping(stream: NodeJS.WriteStream, keep: TextKeeper): Restore {
  const write = stream.write;
  Object.assign(stream, { write: (text: string) => { keep(text); return true; } });
  return () => void Object.assign(stream, { write });
}

/** Name `directory` as this process's slot directory, until the answer is called. */
function slotDirectoryNamed(directory: string): Restore {
  const before = process.env[SLOT_DIR_ENV];
  process.env[SLOT_DIR_ENV] = directory;
  return () => {
    if (before === undefined) Reflect.deleteProperty(process.env, SLOT_DIR_ENV);
    else process.env[SLOT_DIR_ENV] = before;
  };
}

/** The time `hoursAgo` hours before now, as an ISO string. */
const at = (hoursAgo: number): string => new Date(Date.now() - hoursAgo * 3_600_000).toISOString();

/** A line of the waits log for a wait of `ms` that ended now. */
const waited = (ms: number): string => `${new Date().toISOString()}\t1\t/w\t${ms}\t0\tb\n`;

describe("every acquire is recorded, and `report` reads it", () => {
  test("the report reads only its window, and counts a suite that ran outside a slot into the most at one moment", () => {
    const directory = fresh("report");
    writeFileSync(join(directory, RUNS_LOG), `${at(30)}\t0\t1\t2\t5\told\n${at(2)}\t0\t2\t2\t1\ta\n${at(1)}\t1\t3\t1\t0\tb\n`);
    writeFileSync(join(directory, WAITS_LOG), `${at(30)}\t1\t/w\t999000\t0\told\n${at(1)}\t3\t/w\t65000\t1\tb\n`);
    const report = slotReport({ dir: directory, hours: 24 });
    assert.match(report, /slotted runs: 2\nmost slots held at one moment: 2\nmost suites at one moment, with those outside a slot: 3 /);
    assert.match(report, /runs that waited: 1, the longest 1m05s\n/);
  });

  test("the longest wait the report names is the longest, wherever it stands in the log", () => {
    const directory = fresh("longest");
    writeFileSync(join(directory, WAITS_LOG), [5000, 65_000, 9000].map(waited).join(""));
    assert.match(slotReport({ dir: directory, hours: 1 }), /runs that waited: 3, the longest 1m05s\n/);
  });

  test("the report counts and lists the runs ended at the ceiling in its window", () => {
    const directory = fresh("ended-report");
    const recent = at(1);
    writeFileSync(join(directory, OVERRUNS_LOG), `${at(30)}\t1\t3600000\t0\told\n${recent}\t42\t3600000\t1\tticket HEY-1 · rstest\n`);
    const report = slotReport({ dir: directory, hours: 24 });
    assert.ok(report.includes(`runs ended at the ceiling: 1\nended at the ceiling: ${recent}, pid 42, slot 1, \`ticket HEY-1 · rstest\`\n`), report);
  });

  test("a directory nothing was recorded in reports no runs, and the CLI refuses what it does not know", async () => {
    const directory = fresh("empty-report");
    const reported = await cli(directory, "report", "--hours", "1");
    assert.match(reported.stdout, /slotted runs: 0\nmost slots held at one moment: 0\n/);
    const badHours = await cli(directory, "report", "--hours", "x");
    assert.equal(badHours.status, 2);
    const unknown = await cli(directory, "nothing");
    assert.match(unknown.stderr, /usage:/);
  });
});

/** The pids that `runsOutsideSlot` finds in a fake `/proc` of `processes`. */
const outside = (processes: FakeProcess[]): number[] => runsOutsideSlot(procOf(processes)).map(({ pid }) => pid);

/** A fake `/proc` in a new directory, holding each of `processes`; the directory is returned. */
function procOf(processes: FakeProcess[]): string {
  const directory = fresh("proc");
  for (const fake of processes) addProcess(directory, fake);
  return directory;
}

/**
 * Write the `stat`, `cmdline` and `environ` of one fake process into `directory`, as a `/proc` entry: its `pid`, its `ppid`, its `argv` and its `environ`.
 */
function addProcess(directory: string, [pid, ppid, argv, environ = "PATH=/bin"]: FakeProcess): void {
  const entry = join(directory, String(pid));
  mkdirSync(entry);
  writeFileSync(join(entry, "stat"), `${pid} (a b) S ${ppid} ${"0 ".repeat(14)}5`);
  writeFileSync(join(entry, "cmdline"), `${argv.join("\0")}\0`);
  writeFileSync(join(entry, "environ"), `${environ}\0`);
}

describe("the runs that hold no slot", () => {
  const WORKER = ["/usr/bin/node", "/x/dist/worker.js"];
  const HOLDER = ["/bin/sh", "-c", "script", HOLDER_NAME];
  const RSTEST = ["node", "/x/node_modules/@rstest/core/bin/rstest.js", "run"];

  test("an rstest run with workers and no slot is one, with its niceness", () => {
    const [run, ...more] = runsOutsideSlot(procOf([[10, 1, RSTEST], [11, 10, WORKER]]));
    assert.deepEqual([run.pid, run.nice, run.kind, more.length], [10, 5, "rstest", 0]);
  });

  test("a run that holds a slot is not: its environment never shows it, and its holder does", () => {
    assert.deepEqual(outside([[10, 1, RSTEST], [11, 10, WORKER], [12, 10, HOLDER]]), []);
  });

  test("a run whose environment cannot be read is not: another user's process is no evidence that it holds no slot", () => {
    const proc = procOf([[10, 1, RSTEST], [11, 10, WORKER]]);
    rmSync(join(proc, "10", "environ"));
    assert.deepEqual(runsOutsideSlot(proc), []);
  });

  test("a run started inside a slot is not", () => {
    assert.deepEqual(outside([[10, 1, RSTEST, `${SLOT_ENV}=1`], [11, 10, WORKER]]), []);
  });

  test("a run still waiting for a slot has no worker yet, and `rstest list` runs no test", () => {
    assert.deepEqual(outside([[10, 1, RSTEST], [20, 1, [...RSTEST.slice(0, 2), "list"]], [21, 20, WORKER]]), []);
  });

  test("a run a suite starts is part of that suite's count", () => {
    assert.deepEqual(outside([[10, 1, RSTEST], [11, 10, WORKER], [12, 11, RSTEST], [13, 12, WORKER]]), [10]);
  });

  test("a typecheck with no slot is listed too", () => {
    assert.deepEqual(outside([[10, 1, ["node", "/x/node_modules/.bin/../typescript/bin/tsc", "--noEmit"]]]), [10]);
  });
});

describe("where the slot is taken", () => {
  test("the label names the ticket, or says there is none", () => {
    assert.equal(labelWithTicket("rstest", { ATOMAUT_TICKET: "HEY-1" }), "ticket HEY-1 · rstest");
    assert.equal(labelWithTicket("rstest", {}, "/no-proc"), "no ticket · rstest");
  });

  for (const config of CONFIGS) {
    const path = join(REPO, config);
    test(`${config} holds a slot before its config is read`, { skip: !existsSync(path) }, () => {
      assert.match(readFileSync(path, "utf8"), /^await holdSuiteSlot\(\{ label: `rstest \(\$\{root\}\)` \}\);$/m);
    });
  }
});
