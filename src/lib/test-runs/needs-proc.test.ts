import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { needsProc } from "./needs-proc.ts";

const HERE = fileURLToPath(import.meta.url);

test("a machine that has the file runs the test, and one without it skips with that reason", () => {
  assert.equal(needsProc(HERE), false);
  assert.equal(needsProc(`${HERE}.missing`), "it needs /proc, which this machine does not have");
});

test("unless told otherwise it looks for /proc/self/stat", () => {
  assert.equal(needsProc(), needsProc("/proc/self/stat"));
});
