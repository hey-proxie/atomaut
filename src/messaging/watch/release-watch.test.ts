import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { atMostEvery, clearRestartNote, NOTE_FRESH_MS, isReleaseReplaced, restartsItself, writeRestartNote } from "./release-watch.ts";

/** A tool folder with two releases and `current` pointing at the first: what an install in version folders has. */
function tool() {
  const root = temporaryDirectory("release-watch-");
  for (const name of ["v1", "v2"]) mkdirSync(join(root, "versions", name, "src"), { recursive: true });
  symlinkSync(join(root, "versions", "v1"), join(root, "current"));
  return { root, entry: join(root, "current", "src", "bin.ts"), loaded: join(root, "versions", "v1"),
    swap: (name: string) => { rmSync(join(root, "current")); symlinkSync(join(root, "versions", name), join(root, "current")); } };
}

test("a listener started through `current` is replaced once `current` names another release, and not before", () => {
  const install = tool();
  assert.equal(isReleaseReplaced(install), false);
  install.swap("v2");
  assert.equal(isReleaseReplaced(install), true);
  assert.equal(isReleaseReplaced({ entry: undefined, loaded: install.loaded }), false, "no entry, nothing to compare");
  assert.equal(isReleaseReplaced({ entry: join(install.root, "versions", "v2", "src", "bin.ts"), loaded: install.loaded }), false, "a process started from a release folder, not through `current`");
  rmSync(join(install.root, "current"));
  assert.equal(isReleaseReplaced(install), false, "a `current` that is gone is not a new release");
});

test("the question is asked at most once a window, and its answer kept in between", () => {
  let [clock, asked] = [0, 0];
  const ask = atMostEvery(() => { asked += 1; return asked > 1; }, { every: 5_000, now: () => clock });
  assert.equal(ask(), false);
  clock = 4_999;
  assert.equal(ask(), false);
  assert.equal(asked, 1);
  clock = 5_000;
  assert.equal(ask(), true);
  assert.equal(asked, 2);
});

/**
 * A process that is running only when it is pid 41.
 * @param pid the process id
 */
const isPid41Running = (pid: number) => pid === 41;

test("the updater leaves the restart to a listener whose note is fresh and names a running process; a stale, missing, foreign or dead one it restarts", () => {
  const state = temporaryDirectory("release-note-");
  assert.equal(restartsItself(state, { now: 0, alive: isPid41Running }), false, "no note");
  writeRestartNote(state, { pid: 41, at: 1_000, root: "/r" });
  assert.equal(restartsItself(state, { now: 1_000 + NOTE_FRESH_MS - 1, alive: isPid41Running }), true);
  assert.equal(restartsItself(state, { now: 1_000 + NOTE_FRESH_MS, alive: isPid41Running }), false, "stale");
  writeRestartNote(state, { pid: 42, at: 1_000, root: "/r" });
  assert.equal(restartsItself(state, { now: 1_000, alive: isPid41Running }), false, "its process is gone");
  writeFileSync(join(state, "listener-restarts-itself.json"), "not json");
  assert.equal(restartsItself(state, { now: 1_000, alive: isPid41Running }), false, "unreadable");
  writeRestartNote(state, { pid: 41, at: 1_000, root: "/r" });
  clearRestartNote(state);
  assert.equal(restartsItself(state, { now: 1_000, alive: isPid41Running }), false, "cleared when the listener ends");
});
