import assert from "node:assert/strict";
import { test } from "node:test";

import { isProcessRunning } from "./process-running.test.support.ts";

const failing = (code: string) => (): string => { throw Object.assign(new Error(`${code}: read`), { code }); };

test("a process that ends before its state is opened, or between the open and the read, does not run", () => {
  assert.equal(isProcessRunning(7, failing("ENOENT")), false);
  assert.equal(isProcessRunning(7, failing("ESRCH")), false);
});

test("a process runs until it has ended, whatever its name holds", () => {
  assert.equal(isProcessRunning(7, () => "7 (node) S 1 7"), true);
  assert.equal(isProcessRunning(7, () => "7 (a) Z b) R 1 7"), true);
  assert.equal(isProcessRunning(7, () => "7 (node) Z 1 7"), false);
  assert.equal(isProcessRunning(7, () => "7 (node) X 1 7"), false);
});

test("a state that cannot be read for another reason is an error, not an end", () => {
  assert.throws(() => isProcessRunning(7, failing("EACCES")), /EACCES/);
});
