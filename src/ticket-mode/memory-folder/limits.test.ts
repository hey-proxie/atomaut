/** HEY-487: a run's share of memory and its ceiling, with the sizes injected. */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { test } from "node:test";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { bytesUnder, FULL_MARKER, MemoryLimits, RUN_CEILING_BYTES, RUN_SHARE_BYTES } from "./limits.ts";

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
