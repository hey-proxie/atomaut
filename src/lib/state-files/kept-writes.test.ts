import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, test } from "node:test";

import { temporaryDirectory } from "../temporary-fixture.ts";
import { endBackgroundWrites } from "./kept-writes.test.support.ts";
import { forgetIfLost, keptFailures, keptIdle, keptLanded, keptLanding, readKept, startBackgroundWrites, stopBackgroundWrites, writeKept } from "./kept-writes.ts";

afterEach(endBackgroundWrites);

const onDrive = (path: string): string | null => (existsSync(path) ? readFileSync(path, "utf8") : null);

test("HEY-490: without background writing a write is on the drive on return, and a write that cannot be made throws", () => {
  const directory = temporaryDirectory("kept-writes-");
  void writeKept(join(directory, "deep", "a.json"), "one");
  assert.equal(onDrive(join(directory, "deep", "a.json")), "one");
  writeFileSync(join(directory, "file"), "");
  assert.throws(() => writeKept(join(directory, "file", "a.json"), "one"));
});

test("HEY-490: a background write leaves the caller before the drive has it, is read back at once, and lands whole in the order asked, across files", async () => {
  const directory = temporaryDirectory("kept-writes-");
  const [first, second] = [join(directory, "first.json"), join(directory, "second.json")];
  writeFileSync(first, "before");
  startBackgroundWrites(() => undefined);
  const landed = writeKept(first, "one");
  const later = writeKept(second, "two");
  assert.equal(onDrive(first), "before");
  assert.equal(readKept(first), "one");
  await later;
  assert.equal(onDrive(first), "one", "the earlier file is there by the time the later one is");
  await landed;
  assert.equal(onDrive(second), "two");
});

test("HEY-490: of two writes of one file the later is what is read and what stays", async () => {
  const path = join(temporaryDirectory("kept-writes-"), "a.json");
  startBackgroundWrites(() => undefined);
  const first = writeKept(path, "one");
  void writeKept(path, "two");
  await first;
  assert.equal(readKept(path), "two");
  await keptLanded();
  assert.equal(onDrive(path), "two");
});

test("HEY-490: a background write that fails is said, rejects, leaves the file as it was and lets later writes land", async () => {
  const directory = temporaryDirectory("kept-writes-");
  const path = join(directory, "a.json");
  writeFileSync(path, "before");
  mkdirSync(`${path}.next`);
  const said: string[] = [];
  startBackgroundWrites((line) => { said.push(line); });
  const landed = writeKept(path, "one");
  const all = assert.rejects(keptLanded());
  await assert.rejects(landed);
  await all;
  await writeKept(join(directory, "b.json"), "two");
  assert.equal(readKept(path), "before");
  assert.match(said.join("\n"), /a\.json cannot be written/);
});

test("HEY-490: what still waits is on the drive when background writing stops, as it is at exit", () => {
  const path = join(temporaryDirectory("kept-writes-"), "a.json");
  startBackgroundWrites(() => undefined);
  void writeKept(path, "one");
  stopBackgroundWrites();
  assert.equal(onDrive(path), "one");
});

test("HEY-490: a file that is not there reads as null", () => {
  const directory = temporaryDirectory("kept-writes-");
  assert.equal(readKept(join(directory, "none.json")), null);
});

test("HEY-490: a write that failed after the moment asked about refuses the wait, although it failed before the wait began", async () => {
  const directory = temporaryDirectory("kept-writes-");
  writeFileSync(join(directory, "file"), "");
  startBackgroundWrites(() => undefined);
  const before = keptFailures();
  await assert.rejects(writeKept(join(directory, "file", "a.json"), "one"));
  await assert.rejects(keptLanded(before), /ENOTDIR|EEXIST/);
});

test("HEY-490: a caller that holds what it wrote is told to drop it when that write fails", async () => {
  const directory = temporaryDirectory("kept-writes-");
  writeFileSync(join(directory, "file"), "");
  startBackgroundWrites(() => undefined);
  const path = join(directory, "file", "a.json");
  let isHeld = true;
  void writeKept(path, "one");
  forgetIfLost(path, () => { isHeld = false; });
  await assert.rejects(keptLanding(path));
  assert.equal(isHeld, false);
});

test("HEY-490: the writer says nothing is pending only once the writes asked while it was waited on have ended too", async () => {
  const directory = temporaryDirectory("kept-writes-");
  const later = join(directory, "later.json");
  startBackgroundWrites(() => undefined);
  void askAfter(writeKept(join(directory, "first.json"), "one"), later);
  await keptIdle();
  assert.equal(onDrive(later), "two");
});

async function askAfter(earlier: Promise<void>, path: string): Promise<void> {
  await earlier;
  void writeKept(path, "two");
}
