/** HEY-487: a run's share of memory and its ceiling, with the sizes injected. */
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { after, test } from "node:test";

import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { bytesUnder, FULL_MARKER, liveLimitSeams, MemoryLimits, RUN_CEILING_BYTES, RUN_SHARE_BYTES } from "./limits.ts";
import type { LimitSeams } from "./limits.types.ts";

const GIB = 1024 ** 3;

/** A base holding one run's folder with an entry for each of `sizes`, and the limits over it that read those sizes. */
function held(sizes: Record<string, number>) {
  const base = temporaryDirectory("memory-limits-");
  const folder = join(base, "run-t-HEY-1");
  mkdirSync(folder);
  for (const name of Object.keys(sizes)) mkdirSync(join(folder, name, "inner"), { recursive: true });
  const said: string[] = [];
  const limits = new MemoryLimits(base, { bytesUnder: async (path) => sizes[basename(path)] ?? 0, say: (line) => { said.push(line); } });
  return { base, folder, limits, said, isFull: () => existsSync(join(folder, FULL_MARKER)) };
}

test("HEY-487: over 1 GB a run's folder is marked full, and back under it the mark goes", async () => {
  assert.equal(RUN_SHARE_BYTES, GIB);
  const sizes = { a: GIB };
  const run = held(sizes);
  await run.limits.onSample();
  assert.equal(run.isFull(), false);
  sizes.a = GIB + 1;
  await run.limits.onSample();
  assert.equal(run.isFull(), true);
  assert.deepEqual(readdirSync(run.folder).toSorted(compareCodeUnits), [FULL_MARKER, "a"]);
  sizes.a = 1;
  await run.limits.onSample();
  assert.deepEqual([run.isFull(), run.said], [false, []]);
});

test("HEY-487: over 2 GB the largest entries go first until the run is within 1 GB, and it is logged", async () => {
  assert.equal(RUN_CEILING_BYTES, 2 * GIB);
  const run = held({ small: 0.2 * GIB, largest: 1.5 * GIB, middle: 0.9 * GIB });
  await run.limits.onSample();
  assert.deepEqual(readdirSync(run.folder), ["small"], "0.9 + 0.2 GB is still over the share, so the middle one goes too");
  assert.match(run.said[0]!, /holds 2\.6 GB, over its ceiling of 2\.0 GB/);
  assert.equal(run.said[1], `removed ${join(run.folder, "largest")} (1.5 GB)`);
  assert.equal(run.said[2], `removed ${join(run.folder, "middle")} (0.9 GB)`);
});

test("HEY-487: within 2 GB nothing is removed, and what is not a run's folder is left", async () => {
  const run = held({ a: 2 * GIB });
  writeFileSync(join(run.base, "stray"), "");
  await run.limits.onSample();
  assert.deepEqual(readdirSync(run.folder).toSorted(compareCodeUnits), [FULL_MARKER, "a"]);
});

test("HEY-487: a symlink is measured as itself and never followed", async () => {
  const outside = temporaryDirectory("memory-outside-");
  writeFileSync(join(outside, "big"), "x".repeat(1_000_000));
  const folder = temporaryDirectory("memory-inside-");
  symlinkSync(outside, join(folder, "link"));
  assert.ok((await bytesUnder(folder)) < 100_000);
  assert.ok((await bytesUnder(outside)) >= 1_000_000);
  assert.equal(await bytesUnder(join(folder, "gone")), 0);
});

test("HEY-487: removal stops as soon as the run is within 1 GB", async () => {
  const run = held({ largest: 1.5 * GIB, rest: GIB });
  await run.limits.onSample();
  assert.deepEqual([readdirSync(run.folder), run.isFull()], [["rest"], false]);
});

test("HEY-487: a file over the ceiling is removed as a folder is", async () => {
  const run = held({});
  writeFileSync(join(run.folder, "file"), "");
  const sizes = new MemoryLimits(run.base, { bytesUnder: async () => 3 * GIB, say: () => {} });
  await sizes.onSample();
  assert.deepEqual(readdirSync(run.folder), []);
});

test("HEY-487: only the run folders under the base are looked at, and a look that comes while one runs is skipped", async () => {
  const run = held({ a: 1 });
  mkdirSync(join(run.base, "someone-else", "b"), { recursive: true });
  const measured: string[] = [];
  const limits = new MemoryLimits(run.base, { bytesUnder: async (path) => { measured.push(basename(path)); return 0; }, say: () => {} });
  await Promise.all([limits.onSample(), limits.onSample()]);
  await limits.onSample();
  assert.deepEqual(measured, ["a", "a"]);
});

test("HEY-487: what cannot be removed or unmarked is said in one line, and frees nothing", { skip: process.getuid?.() === 0 }, async () => {
  const run = held({ stuck: 3 * GIB });
  chmodSync(run.folder, 0o500);
  await run.limits.onSample();
  chmodSync(run.folder, 0o700);
  assert.match(run.said[1]!, /stuck could not be removed: [^\n]*(EACCES|EPERM)/);
  assert.match(run.said[2]!, /could not be held to its limits: [^\n]*EACCES[^\n]*$/);
  const marked = held({ a: 1 });
  mkdirSync(join(marked.folder, FULL_MARKER));
  await marked.limits.onSample();
  assert.match(marked.said[0]!, /could not be held to its limits/);
});

test("HEY-487: the live sizes are the blocks a file takes, and its lines go where they are sent", async () => {
  const said: string[] = [];
  const seams = liveLimitSeams((line) => { said.push(line); });
  const file = join(temporaryDirectory("memory-size-"), "file");
  writeFileSync(file, "x".repeat(10_000));
  assert.equal(await seams.bytesUnder(file), statSync(file).blocks * 512);
  seams.say("a line");
  assert.deepEqual(said, ["a line"]);
});

test("HEY-487: a file with a run folder's name is no run", async () => {
  const run = held({ a: 1 });
  writeFileSync(join(run.base, "run-t-a-file"), "");
  await run.limits.onSample();
  assert.deepEqual(run.said, []);
});

test("HEY-487: a folder over the ceiling is removed from a base in shared memory, outside the temporary folders", { skip: !existsSync("/dev/shm") }, async () => {
  const base = temporaryDirectory("atomaut-test-", "/dev/shm");
  after(() => rmSync(base, { recursive: true, force: true }));
  mkdirSync(join(base, "run-t-HEY-1", "large"), { recursive: true });
  await new MemoryLimits(base, { bytesUnder: async () => 3 * GIB, say: () => {} }).onSample();
  assert.deepEqual(readdirSync(join(base, "run-t-HEY-1")), []);
});

test("HEY-494: removing an over-size entry follows no link out of the memory folder", async () => {
  const outside = temporaryDirectory("memory-outside-");
  writeFileSync(join(outside, "kept"), "");
  const run = held({ folder: 2 * GIB, link: 1.5 * GIB });
  rmSync(join(run.folder, "link"), { recursive: true });
  symlinkSync(outside, join(run.folder, "link"));
  symlinkSync(outside, join(run.folder, "folder", "inner", "link"));
  await run.limits.onSample();
  assert.deepEqual(readdirSync(run.folder), []);
  assert.deepEqual(readdirSync(outside), ["kept"]);
});

/** A base holding two run folders with one entry each, and what the limits over it said while `bytesUnderStandIn` sized the entries. */
async function saidOverTwoRuns(bytesUnderStandIn: LimitSeams["bytesUnder"]) {
  const base = temporaryDirectory("memory-gone-");
  for (const name of ["run-t-HEY-1", "run-t-HEY-2"]) mkdirSync(join(base, name, "a"), { recursive: true });
  const said: string[] = [];
  await new MemoryLimits(base, { bytesUnder: bytesUnderStandIn, say: (line) => { said.push(line); } }).onSample();
  return { base, said };
}

test("HEY-500: a run's folder that goes between the listing and the reading says nothing", async () => {
  const run = await saidOverTwoRuns(async (path) => {
    const measuring = dirname(path);
    const other = join(dirname(measuring), basename(measuring) === "run-t-HEY-1" ? "run-t-HEY-2" : "run-t-HEY-1");
    rmSync(other, { recursive: true, force: true });
    return 0;
  });
  assert.deepEqual([readdirSync(run.base).length, run.said], [1, []]);
});

test("HEY-500: a run's folder that goes before it is marked full says nothing", async () => {
  const run = await saidOverTwoRuns(async (path) => {
    rmSync(dirname(path), { recursive: true });
    return RUN_SHARE_BYTES + 1;
  });
  assert.deepEqual([readdirSync(run.base), run.said], [[], []]);
});

test("HEY-500: a link in the marker's place that leads nowhere is still logged", async () => {
  const run = held({ a: RUN_SHARE_BYTES + 1 });
  symlinkSync(join(run.base, "gone", "marker"), join(run.folder, FULL_MARKER));
  await run.limits.onSample();
  assert.equal(run.said.length, 1);
  assert.match(run.said[0]!, /could not be held to its limits: ELOOP/);
});

test("HEY-500: a folder that may not be read is still logged", { skip: process.getuid?.() === 0 }, async () => {
  const run = held({ a: 1 });
  chmodSync(run.folder, 0o000);
  await run.limits.onSample();
  chmodSync(run.folder, 0o700);
  assert.equal(run.said.length, 1);
  assert.match(run.said[0]!, /could not be held to its limits: EACCES/);
});

test("HEY-500: an entry that goes by itself before its removal counts as freed and says nothing", async () => {
  const run = held({ largest: 0, smaller: 0 });
  const largest = join(run.folder, "largest");
  const bytesUnderStandIn = async (path: string) => {
    if (path !== largest) return 0.9 * GIB;
    if (!existsSync(largest)) return 0;
    rmSync(largest, { recursive: true });
    return 1.5 * GIB;
  };
  const said: string[] = [];
  await new MemoryLimits(run.base, { bytesUnder: bytesUnderStandIn, say: (line) => { said.push(line); } }).onSample();
  assert.deepEqual([readdirSync(run.folder), run.isFull()], [["smaller"], false]);
  assert.equal(said.length, 1);
  assert.match(said[0]!, /over its ceiling/);
});
