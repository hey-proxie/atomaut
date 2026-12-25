// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- a child held in memory; no program is started
/** HEY-387: how the supervisor sees a command that exits while its output is still open */
import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import { watched } from "./watched-child.ts";
import type { CleanDetail } from "./watched-child.types.ts";

/** A child held in memory, watched with `said` as what is said of its exit of 0. */
function watchedFake(said: CleanDetail) {
  const child = new EventEmitter();
  return { child, seen: watched(child as ChildProcess, { drainMs: 50, endOthers: async () => {}, cleanDetail: said }) };
}

test("HEY-387: a command that has exited 0 is not taken for one that still runs while its output stays open", async () => {
  const { child, seen } = watchedFake(() => "exit 0");
  child.emit("exit", 0, null);
  assert.deepEqual(await seen.exitWithin(0), { isClean: true, detail: "exit 0" });
});

test("HEY-387: what an exit of 0 says is read after the last output, and a failure says its code at once", async () => {
  let last = "";
  const clean = watchedFake(() => last);
  clean.child.emit("exit", 0, null);
  setImmediate(() => {
    last = "late line";
    clean.child.emit("close");
  });
  const exited = await clean.seen.exitWithin(0);
  assert.equal(exited?.detail, "late line");
  const failed = watchedFake(() => "unused");
  failed.child.emit("exit", 3, null);
  assert.deepEqual(await failed.seen.exitWithin(0), { isClean: false, detail: "exit 3" });
});
