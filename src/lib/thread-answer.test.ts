import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "./temporary-fixture.ts";
import { threadAnswer } from "./thread-answer.ts";

/** A thread's script that is `source`. */
function script(source: string): string {
  const file = join(temporaryDirectory("thread-answer-"), "thread.mjs");
  writeFileSync(file, source);
  return file;
}

test("a thread's answer is what it posts, from what it was given", async () => {
  const echo = script('import { parentPort, workerData } from "node:worker_threads"; parentPort.postMessage(workerData);');
  assert.deepEqual(await threadAnswer(echo, { ask: 1 }), { ask: 1 });
});

test("a thread that throws, or ends with no answer, rejects", async () => {
  await assert.rejects(threadAnswer(script('throw new Error("spoilt");'), null), /spoilt/);
  await assert.rejects(threadAnswer(script(""), null), /ended with status 0 and no answer/);
});
