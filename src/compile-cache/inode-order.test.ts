/**
 * HEY-509: a set-aside folder is emptied in inode order, while the disk is calm, and only while its guards hold. Every case runs over a temporary cache folder and atomaut home, with an injected
 * lister, clock, pause and pressure read.
 * @module
 */
import assert from "node:assert/strict";
import { closeSync, existsSync, mkdirSync, opendirSync, openSync, readdirSync, readFileSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { test } from "node:test";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { DOOMED_PREFIX } from "./cache-root.ts";
import { runCommand, TIMER_RUN_MS, writeJournalLine } from "./command-program.ts";
import type { CommandDependencies } from "./command.types.ts";
import { aged, folder, host, listed, noPile, NOW, status, timer, UNUSED, USED } from "./compile-cache.test.support.ts";
import { BATCH_ENTRIES } from "./inode-order.ts";
import type { BatchLister } from "./inode-order.types.ts";
import type { Between } from "./inode-order.test.types.ts";
import type { EntryStream } from "./pass.types.ts";
import { PRESSURE_WAIT_MS, SET_ASIDE_PACE } from "./pace.ts";
import { statusPath } from "./status.ts";
import { PROGRESS_EVERY } from "./whole-folder.ts";

const DOOMED = DOOMED_PREFIX + UNUSED;
const pressed = (avg10: number) => `some avg10=50.00 avg60=1.00 avg300=1.00 total=1\nfull avg10=${avg10.toFixed(2)} avg60=1.00 avg300=1.00 total=1\n`;
const names = (count: number) => Array.from({ length: count }, (_, i) => `e${String(i).padStart(6, "0")}`);

/** {@link listed}, which notes each call in `calls`. */
const counted = (calls: unknown[][]): BatchLister => (directory, limit) => {
  calls.push([basename(directory), limit]);
  return listed(directory, limit);
};

test("with io full avg10 at 2 nothing is removed, and the folder is emptied once it is under 2", () => {
  let reads = 0;
  const seen: number[] = [];
  const calls: unknown[][] = [];
  let directory = "";
  const made = setAsideHost(3, {
    listBatch: counted(calls),
    pressure: () => {
      seen.push(readdirSync(directory).length);
      return pressed(reads++ < 7 ? 2 : 1.99);
    },
  });
  directory = made.directory;
  timer(made.at);
  assert.deepEqual(seen.slice(0, 8), [3, 3, 3, 3, 3, 3, 3, 3]);
  assert.deepEqual(made.at.pauses, Array.from({ length: 6 }, () => PRESSURE_WAIT_MS));
  assert.equal(existsSync(directory), false);
});

test("pressure that rises half way stops the removals at the next group of 100", () => {
  let directory = "";
  const atWait: number[] = [];
  const made = setAsideHost(250, {
    pressure: () => {
      const left = readdirSync(directory).length;
      if (left > 150) return pressed(0);
      atWait.push(left);
      return pressed(atWait.length < 3 ? 2 : 0);
    },
  });
  directory = made.directory;
  timer(made.at);
  assert.deepEqual(atWait.slice(0, 3), [150, 150, 150]);
  assert.deepEqual(made.at.pauses, [SET_ASIDE_PACE.restMs, PRESSURE_WAIT_MS, PRESSURE_WAIT_MS, SET_ASIDE_PACE.restMs]);
  assert.equal(SET_ASIDE_PACE.restMs, 250);
});

test("the entries are removed in the order of the inode numbers the lister gave, a batch of 500,000 at a time", () => {
  let directory = "";
  const order: string[] = [];
  const limits: number[] = [];
  const backwards: BatchLister = (path, limit) => {
    limits.push(limit);
    return listed(path, limit).map((entry) => ({ ...entry, ino: 1_000 - Number(entry.name.slice(1)) }));
  };
  const made = setAsideHost(201, {
    listBatch: backwards,
    pause: () => {
      const left = new Set(readdirSync(directory));
      order.push(...names(201).filter((name) => !left.has(name) && !order.includes(name)));
    },
  });
  directory = made.directory;
  timer(made.at);
  assert.deepEqual(order.slice(0, 100), names(201).slice(101), "the first hundred removed are those with the lowest inode numbers");
  assert.deepEqual(limits, [BATCH_ENTRIES, BATCH_ENTRIES]);
  assert.equal(BATCH_ENTRIES, 500_000);
});

test("a folder whose name is not a set-aside one is not listed or touched", () => {
  const calls: unknown[][] = [];
  const at = host({ listBatch: counted(calls) });
  noPile(at);
  const foreign = folder(at.root, `${DOOMED_PREFIX}not-a-version`, { entries: { a: 30 } });
  const other = folder(at.root, `${DOOMED}-1001`, { entries: { a: 30 } });
  timer(at);
  assert.deepEqual([calls, readdirSync(foreign), readdirSync(other)], [[], ["a"], ["a"]]);
});

test("a symlink with a set-aside name is not listed, and what it points at stays", () => {
  const calls: unknown[][] = [];
  const at = host({ listBatch: counted(calls) });
  noPile(at);
  const outside = folder(at.home, "outside", { entries: { a: 30 } });
  symlinkSync(outside, join(at.root, DOOMED));
  timer(at);
  assert.deepEqual([calls, readdirSync(outside)], [[], ["a"]]);
});

test("a folder in use is not listed or touched", () => {
  const calls: unknown[][] = [];
  const at = host({ listBatch: counted(calls) });
  noPile(at);
  const used = folder(at.root, USED, { entries: { young: 1 } });
  const written = folder(at.root, UNUSED, { entries: { a: 1 }, written: 0.5 });
  timer(at);
  assert.deepEqual([calls, readdirSync(used), readdirSync(written)], [[], ["young"], ["a"]]);
});

test("a listing, and a pile without permission, never call the lister", () => {
  const calls: unknown[][] = [];
  const at = host({ listBatch: counted(calls) });
  const directory = folder(at.root, DOOMED, { entries: { a: 30 } });
  runCommand([], at.deps);
  timer(at);
  assert.deepEqual([calls, readdirSync(directory)], [[], ["a"]]);
});

/** A run over a set-aside folder of which the lister gives one entry at a time: `between` acts after the first batch, and the run says `why` it left the folder. */
function assertStopsBetweenBatches(between: Between, why: string): void {
  let calls = 0;
  let home = "";
  const oneAtATime: BatchLister = (path) => {
    calls += 1;
    return calls === 1 ? listed(path, 1) : assert.fail("listed again");
  };
  const made = setAsideHost(3, {
    listBatch: oneAtATime,
    pressure: () => {
      if (calls === 1 && readdirSync(made.directory).length === 2) between(made.directory, home);
      return null;
    },
  });
  home = made.at.home;
  const lines = timer(made.at);
  assert.ok(lines.includes(`  ${DOOMED} was left: ${why}`), lines.join("\n"));
  assert.equal(status(made.at).complete, false);
}

test("a folder swapped for another between two batches is left", () => {
  let swapped = "";
  assertStopsBetweenBatches((directory, home) => {
    renameSync(directory, join(home, "first"));
    mkdirSync(directory);
    writeFileSync(join(directory, "new"), "");
    swapped = directory;
  }, "it is not the folder its turn began with");
  assert.deepEqual(readdirSync(swapped), ["new"]);
});

test("a folder swapped for a symlink between two batches is left", () => {
  let outside = "";
  assertStopsBetweenBatches((directory, home) => {
    outside = join(home, "first");
    renameSync(directory, outside);
    symlinkSync(outside, directory);
  }, "it is not a directory");
  assert.equal(readdirSync(outside).length, 2);
});

test("a permission taken back between two batches stops the pile being removed", () => {
  let lists = 0;
  const at = host({
    listBatch: (path) => {
      lists += 1;
      const batch = listed(path, 1);
      runCommand(["--hold-clearing"], at.deps);
      return batch;
    },
  });
  const directory = folder(at.root, DOOMED, { entries: { a: 30, b: 30 } });
  runCommand(["--allow-clearing"], at.deps);
  const lines = timer(at);
  assert.deepEqual([lists, readdirSync(directory).length], [1, 2]);
  assert.ok(lines.every((line) => !line.includes(`${DOOMED} was left`)), "no removal of the folder is tried");
});

/** A lister gone wrong: it names a path outside the folder. */
const listsOutside: BatchLister = () => [{ name: "../outside", ino: 1, isDirectory: false }];

/** A host with a set-aside folder of `count` entries, none of it of the pile; `extra` are its other seams. */
function setAsideHost(count: number, extra: Partial<CommandDependencies> = {}) {
  const at = host(extra);
  noPile(at);
  const directory = folder(at.root, DOOMED, { entries: {} });
  for (const name of names(count)) writeFileSync(join(directory, name), "");
  return { at, directory };
}

test("where the folder cannot be listed with inode numbers it is emptied as the stream gives it, at the aged pace, and the run says why", () => {
  let disk = 0;
  const listBatch: BatchLister = () => {
    disk = 9;
    throw new Error("spawnSync python3 ENOENT");
  };
  const made = setAsideHost(101, { listBatch, pressure: () => pressed(disk) });
  const lines = timer(made.at);
  assert.equal(existsSync(made.directory), false);
  assert.deepEqual(made.at.pauses, [1_000]);
  assert.ok(lines.includes(`  ${DOOMED} is emptied in the order its directory gives, not in inode order: spawnSync python3 ENOENT`), lines.join("\n"));
});

test("a directory in a set-aside folder is noted once, and ends the folder's turn", () => {
  const calls: unknown[][] = [];
  const said: string[] = [];
  const directoryFirst: BatchLister = (path, limit) => counted(calls)(path, limit).map((entry) => (entry.isDirectory ? { ...entry, ino: 0 } : entry));
  const made = setAsideHost(2, { listBatch: directoryFirst, say: (line) => { said.push(line); } });
  mkdirSync(join(made.directory, "sub"));
  const lines = timer(made.at);
  assert.deepEqual(readdirSync(made.directory), ["sub"]);
  assert.equal(calls.length, 2);
  assert.equal(lines.filter((line) => line.endsWith("sub is a directory and was left")).length, 1);
  assert.equal(status(made.at).removed.entries, 2);
  assert.equal(said.length, 1, "only the line at the end of the turn");
});

test("progress is said after each 100,000 removals and when the folder's turn ends, with what is left", () => {
  const said: string[] = [];
  const made = setAsideHost(PROGRESS_EVERY + 1, { say: (line) => { said.push(line); } });
  timer(made.at);
  assert.equal(PROGRESS_EVERY, 100_000);
  assert.deepEqual(said, [
    `compile-cache-progress folder=${DOOMED} removed=100000 left_estimate=1`,
    `compile-cache-progress folder=${DOOMED} removed=100001 left_estimate=0`,
  ]);
});

test("a count cut short by the run's time says the estimate is unknown", () => {
  const said: string[] = [];
  const clock = { at: NOW };
  const made = setAsideHost(3, {
    say: (line) => { said.push(line); },
    now: () => clock.at,
    openDir: (path) => {
      if (basename(path) === DOOMED) clock.at = NOW + TIMER_RUN_MS;
      return opendirSync(path);
    },
  });
  timer(made.at);
  assert.deepEqual(said, [`compile-cache-progress folder=${DOOMED} removed=0 left_estimate=unknown`]);
  assert.equal(readdirSync(made.directory).length, 3);
});

test("a progress line that cannot be written stops nothing", () => {
  const made = setAsideHost(1, { say: () => { throw new Error("EAGAIN"); } });
  const lines = timer(made.at);
  assert.equal(existsSync(made.directory), false);
  assert.ok(lines.includes("  progress could not be written: EAGAIN"), lines.join("\n"));
});

test("the count waits while the disk is pressed, before it reads the folder", () => {
  const events: string[] = [];
  let reads = 0;
  const made = setAsideHost(1, {
    pressure: () => {
      events.push("pressure");
      return pressed(reads++ === 1 ? 2 : 0);
    },
    openDir: (path) => {
      events.push(`open ${basename(path)}`);
      return opendirSync(path);
    },
  });
  timer(made.at);
  assert.deepEqual(events.slice(1, 5), ["open node-compile-cache", "pressure", "pressure", `open ${DOOMED}`]);
});

test("a run whose time ran out while it waited for the disk is not followed by a day's rest", () => {
  const calls: unknown[][] = [];
  const made = setAsideHost(1, { pressure: () => pressed(2), listBatch: counted(calls) });
  timer(made.at);
  assert.deepEqual(calls, [], "nothing is listed once the time is up");
  assert.equal(status(made.at).removed.entries, 0);
  assert.equal(status(made.at).lastTimerPass, undefined);
});

test("a pass that waited for the disk and ended in time still rests", () => {
  let reads = 0;
  const made = setAsideHost(1, { pressure: () => pressed(reads++ < 2 ? 2 : 0) });
  timer(made.at);
  assert.equal(status(made.at).lastTimerPass.complete, true);
});

test("Nodes are searched for again before a folder goes whole, so one installed during the run keeps its folder", () => {
  let searches = 0;
  const calls: unknown[][] = [];
  const at = host({
    listBatch: counted(calls),
    nodes: () => ({ versions: new Set(++searches > 2 ? ["24.21.0", "22.22.1"] : ["24.21.0"]), unsure: [] }),
  });
  noPile(at);
  const directory = folder(at.root, UNUSED, { entries: {} });
  aged(join(directory, "a"), 1);
  folder(at.root, UNUSED, { entries: {} });
  timer(at);
  assert.deepEqual([calls, readdirSync(directory)], [[], ["a"]]);
});

test("a used folder that keeps its name is aged before a set-aside folder waits for a calm disk", () => {
  const made = setAsideHost(1, { pressure: () => pressed(2) });
  const used = folder(made.at.root, USED, { entries: { old: 30, young: 1 } });
  timer(made.at);
  assert.deepEqual([readdirSync(used), readdirSync(made.directory).length], [["young"], 1]);
});

test("a refusal at the delete ends the run, and is not taken for a folder that cannot be listed", () => {
  const made = setAsideHost(1, { listBatch: listsOutside });
  assert.throws(() => timer(made.at), /refused at the delete/);
  assert.equal(readdirSync(made.directory).length, 1);
});

test("a search for Nodes that was once unsure keeps every folder, though a later one succeeds", () => {
  let searches = 0;
  const at = host({ nodes: () => ({ versions: new Set(["24.21.0"]), unsure: searches++ === 0 ? ["/proc could not be read"] : [] }) });
  noPile(at);
  const directory = folder(at.root, UNUSED, { entries: { a: 1 } });
  timer(at);
  assert.deepEqual(readdirSync(directory), ["a"]);
});

test("the count reads the pressure at every 1,000 entries, and a set-aside folder rests only after its removals", () => {
  const events: string[] = [];
  const made = setAsideHost(2_000, {
    pressure: () => {
      events.push("pressure");
      return null;
    },
    listBatch: (path, limit) => {
      events.push("list");
      return listed(path, limit);
    },
    openDir: (path) => {
      events.push(basename(path));
      return opendirSync(path);
    },
  });
  timer(made.at);
  const fromCount = events.slice(events.indexOf(DOOMED) + 1);
  assert.deepEqual(fromCount.slice(0, 4), ["pressure", "pressure", "pressure", "list"]);
  assert.equal(made.at.pauses.length, 20);
});

test("used folders are aged first, then set-aside ones, then those that go whole, however the cache lists them", () => {
  const opened: string[] = [];
  const busy = "v20.0.0-x64-9ac5647c-1000";
  const at = host({
    openDir: (path) => {
      opened.push(basename(path));
      return streamInOrder(path, [UNUSED, DOOMED, busy]);
    },
  });
  noPile(at);
  folder(at.root, DOOMED, { entries: { a: 1 } });
  folder(at.root, busy, { entries: { a: 1 }, written: 0.5 });
  folder(at.root, UNUSED, { entries: { a: 1 } });
  timer(at);
  assert.deepEqual(opened.slice(1), [busy, DOOMED, DOOMED_PREFIX + UNUSED]);
});

test("a set-aside folder that only waits for permission is counted after one that this run empties", () => {
  const opened: string[] = [];
  const at = host({
    openDir: (path) => {
      opened.push(basename(path));
      return streamInOrder(path, [DOOMED, DOOMED_PREFIX + USED]);
    },
  });
  folder(at.root, DOOMED, { entries: { a: 30 } });
  const made = Date.now();
  passClockTo(made + 20);
  mkdirSync(join(at.home, ".atomaut"), { recursive: true });
  writeFileSync(statusPath({}, at.home), JSON.stringify({ firstRunAt: new Date(made + 10).toISOString() }));
  const newer = DOOMED_PREFIX + USED;
  folder(at.root, newer, { entries: { a: 1 } });
  timer(at);
  assert.deepEqual(opened.slice(1).filter((name, index, all) => all.indexOf(name) === index), [newer, DOOMED]);
});

test("a progress line is written at once to the descriptor it is given", () => {
  const path = join(temporaryDirectory("inode-order-"), "journal");
  const descriptor = openSync(path, "w");
  writeJournalLine("compile-cache-progress folder=x removed=1 left_estimate=0", descriptor);
  assert.equal(readFileSync(path, "utf8"), "compile-cache-progress folder=x removed=1 left_estimate=0\n");
  closeSync(descriptor);
});

/** Waits until the real clock reads `time`, so that what is made next was made after it: a birth time cannot be set. */
function passClockTo(time: number): void {
  while (Date.now() < time) continue;
}

/** A stream over `directory` that gives the names in `order` first, in that order. */
function streamInOrder(directory: string, order: readonly string[]): EntryStream {
  const rank = (name: string): number => order.indexOf(name);
  const entries = readdirSync(directory, { withFileTypes: true }).toSorted((left, right) => rank(left.name) - rank(right.name));
  return { readSync: () => entries.shift() ?? null, closeSync: () => {} };
}
