import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { holdEndOf, mergeHoldEndsPath, recordHoldEnd } from "./ends.ts";
import type { LoggedWork, Restore } from "./ends.types.ts";

const DAY = 24 * 60 * 60_000;

/** What is written to the board's log (stderr) while `work` runs. */
async function logged(work: LoggedWork): Promise<string> {
  const written: string[] = [];
  const restore = capturing(written);
  try {
    return await writtenBy(work, written);
  } finally {
    restore();
  }
}

/** Has stderr keep what it is given in `written`, and says how to put it back. */
function capturing(written: string[]): Restore {
  const original = process.stderr.write.bind(process.stderr);
  process.stderr.write = (chunk) => {
    written.push(String(chunk));
    return true;
  };
  return () => { process.stderr.write = original; };
}

/** What `written` holds once `work` has run. */
async function writtenBy(work: LoggedWork, written: readonly string[]): Promise<string> {
  await work();
  return written.join("");
}

test("HEY-585: the last end of each pull request is kept, and one older than 7 days is dropped on the next write", async () => {
  const state = temporaryDirectory("hold-ends-");
  assert.equal(await holdEndOf(state, "a"), undefined);
  await recordHoldEnd(state, { url: "a", at: DAY });
  await recordHoldEnd(state, { url: "b", at: 2 * DAY });
  await recordHoldEnd(state, { url: "b", at: 8 * DAY });
  const ends = await Promise.all(["a", "b"].map((url) => holdEndOf(state, url)));
  assert.deepEqual(ends, [DAY, 8 * DAY], "7 days old is kept");
  await recordHoldEnd(state, { url: "c", at: 8 * DAY + 1 });
  const written = readFileSync(mergeHoldEndsPath(state), "utf8");
  assert.deepEqual(JSON.parse(written), { b: 8 * DAY, c: 8 * DAY + 1 });
});

test("HEY-585: an unreadable record knows no end and the next write replaces it, and a write that fails throws nothing", async () => {
  const state = temporaryDirectory("hold-ends-");
  mkdirSync(dirname(mergeHoldEndsPath(state)), { recursive: true });
  writeFileSync(mergeHoldEndsPath(state), "not json");
  assert.equal(await holdEndOf(state, "a"), undefined);
  await recordHoldEnd(state, { url: "a", at: 1 });
  assert.equal(await holdEndOf(state, "a"), 1);
  mkdirSync(`${mergeHoldEndsPath(state)}.tmp`);
  await recordHoldEnd(state, { url: "a", at: 2 });
  assert.equal(await holdEndOf(state, "a"), 1);
});

test("HEY-585: two ends written at once are both kept", async () => {
  const state = temporaryDirectory("hold-ends-");
  await Promise.all(["a", "b"].map((url) => recordHoldEnd(state, { url, at: 1 })));
  const ends = await Promise.all(["a", "b"].map((url) => holdEndOf(state, url)));
  assert.deepEqual(ends, [1, 1]);
});

test("HEY-585: the log says of a record of ends that cannot be read or written, and nothing of one that is not there or is written", async () => {
  const state = temporaryDirectory("hold-ends-");
  assert.equal(await logged(async () => { await holdEndOf(state, "a"); await recordHoldEnd(state, { url: "a", at: 1 }); }), "");
  mkdirSync(`${mergeHoldEndsPath(state)}.tmp`);
  assert.match(await logged(() => recordHoldEnd(state, { url: "a", at: 2 })), /when the hold on a ended could not be recorded/);
  writeFileSync(mergeHoldEndsPath(state), "not json");
  assert.match(await logged(() => holdEndOf(state, "a")), /the record of ended holds could not be read/);
});
