// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- files in a temporary folder
/** HEY-287: ticket mode's reader of the receiver's queue, by a cursor of its own. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { MAX_READ_BYTES, readTail } from "./queue-tail.ts";

function scratch() {
  const folder = temporaryDirectory("queue-tail-");
  const paths = { queuePath: join(folder, "queue.jsonl"), cursorPath: join(folder, "state", "cursor") };
  const append = (text: string): void => appendFileSync(paths.queuePath, text);
  const take = async (): Promise<readonly string[]> => {
    const tail = await readTail(paths);
    await tail.commit();
    return tail.lines;
  };
  return { ...paths, append, take };
}

test("HEY-287: the first look reads none of the old lines, and each later line is read once", async () => {
  const queue = scratch();
  queue.append("old\n");
  assert.deepEqual(await queue.take(), []);
  queue.append("new\n");
  assert.deepEqual(await queue.take(), ["new"]);
  assert.deepEqual(await queue.take(), []);
});

test("HEY-287: a queue that appears after the first look is read from its start", async () => {
  const queue = scratch();
  assert.deepEqual(await queue.take(), []);
  queue.append("first\n");
  assert.deepEqual(await queue.take(), ["first"]);
});

test("HEY-287: a half-written line waits, and nothing moves until the look is committed", async () => {
  const queue = scratch();
  await queue.take();
  queue.append("whole\nha");
  const tail = await readTail(queue);
  assert.deepEqual(tail.lines, ["whole"]);
  assert.deepEqual(await queue.take(), ["whole"]);
  queue.append("lf\n");
  assert.deepEqual(await queue.take(), ["half"]);
});

test("HEY-287: a rename of the queue loses no line", async () => {
  const queue = scratch();
  await queue.take();
  queue.append("before\n");
  assert.deepEqual(await queue.take(), ["before"]);
  queue.append("left behind\n");
  renameSync(queue.queuePath, `${queue.queuePath}.1`);
  queue.append("after\n");
  assert.deepEqual(await queue.take(), ["left behind"]);
  assert.deepEqual(await queue.take(), ["after"]);
});

test("HEY-287: a backlog over the read limit is taken over several looks, whole", async () => {
  const queue = scratch();
  await queue.take();
  const lines = Array.from({ length: 3 }, (_, index) => `${index}`.repeat(MAX_READ_BYTES / 2));
  queue.append(lines.map((text) => `${text}\n`).join(""));
  const taken = [...(await queue.take()), ...(await queue.take()), ...(await queue.take())];
  assert.deepEqual(taken, lines);
});
