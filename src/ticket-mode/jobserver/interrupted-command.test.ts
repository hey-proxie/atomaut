/** HEY-610: what tells that `budget run` lost its output. The streams are stood in for, and no program is started. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { watchOutput } from "./interrupted-command.ts";
import type { FailingStream, WriteFailed } from "./interrupted-command.types.ts";

const ignore: WriteFailed = () => {};

function assertAbandonedOnce(code: string): void {
  const { done, failWith } = watched();
  failWith(code);
  failWith(code);
  assert.deepEqual(done, ["abandoned"], code);
}

/** A watch of one stream that the test fails with a `code`, and what was done. */
function watched() {
  let fail: WriteFailed = ignore;
  const stream: FailingStream = { on: (_event, listener) => void (fail = listener) };
  const done: string[] = [];
  const output = watchOutput({ streams: [stream], isReaderGone: () => false, abandon: () => void done.push("abandoned") });
  return { output, done, failWith: (code: string) => fail(Object.assign(new Error(code), { code })) };
}

test("a write that fails with EPIPE or EIO abandons a run that has no command yet, once", () => {
  for (const code of ["EPIPE", "EIO"]) assertAbandonedOnce(code);
});

test("a write that fails for another reason is thrown, as it was", () => {
  const { done, failWith } = watched();
  assert.throws(() => failWith("ENOSPC"), /ENOSPC/);
  assert.deepEqual(done, []);
});

test("what takes over is done in place of abandoning, and at once when the output is already lost", () => {
  const early = watched();
  early.output.whenLost(() => void early.done.push("ended"));
  early.failWith("EPIPE");
  assert.deepEqual(early.done, ["ended"]);
  const late = watched();
  late.failWith("EPIPE");
  late.output.whenLost(() => void late.done.push("ended"));
  assert.deepEqual(late.done, ["abandoned", "ended"]);
});
