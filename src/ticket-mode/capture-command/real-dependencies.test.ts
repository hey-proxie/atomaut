import assert from "node:assert/strict";
import { mkdirSync,writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { checkoutFolder } from "../capture-command.test.support.ts";
import { openQueueFiles } from "../queue-store/files.ts";
import { emptyQueue, loadQueue } from "../queue-store/queue.ts";
import { CaptureRefusalError } from "../ui-server/capture.ts";
import { checkoutAround, copyQueue } from "./real-dependencies.ts";

test("HEY-274: the copied queue is whole, whether the board keeps it in a database or in one file, and a file that is not there is refused", () => {
  const directory = temporaryDirectory("capture-queue-");
  const [from, to] = [join(directory, "queue.json"), join(directory, "copy", "queue.json")];
  const queue = { ...emptyQueue(2), runLog: { "NBF-1": [{ at: 1, kind: "dismissed" as const }] } };
  openQueueFiles({ path: from, max: 2, log: assert.fail }).save(queue);
  copyQueue(from, to);
  assert.deepEqual(loadQueue(to, 9), queue);
  copyQueue(to, join(directory, "again.json"));
  assert.deepEqual(loadQueue(join(directory, "again.json"), 9), queue);
  assert.throws(() => copyQueue(join(directory, "none.json"), to), CaptureRefusalError);
});

test("HEY-349: the checkout around a folder is found from a nested one, past a package.json of another name, and is null outside one", () => {
  const root = checkoutFolder();
  const nested = join(root, "ui", "src");
  mkdirSync(nested, { recursive: true });
  writeFileSync(join(root, "ui", "package.json"), JSON.stringify({ name: "atomaut-ui" }));
  assert.equal(checkoutAround(root), root);
  assert.equal(checkoutAround(nested), root);
  const other = checkoutFolder("something-else", join(root, "vendor", "other"));
  assert.equal(checkoutAround(other), root, "a folder with the source and another name is passed over");
  assert.equal(checkoutAround(temporaryDirectory("capture-outside-")), null);
});

test("HEY-349: a checkout whose package.json cannot be parsed is an error, never passed over", () => {
  const root = checkoutFolder();
  writeFileSync(join(root, "package.json"), "<<<<<<< HEAD\n");
  assert.throws(() => checkoutAround(root), SyntaxError);
});
