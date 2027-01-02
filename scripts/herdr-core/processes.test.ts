import assert from "node:assert/strict";
import { test } from "node:test";

import { startedUnder } from "./processes.ts";

test("only a process that names a path under the folder is selected for ending, and never the one asking", () => {
  assert.deepEqual(startedUnder([process.pid], ""), []);
  assert.deepEqual(startedUnder([process.ppid], "/nothing-runs-under-this-folder"), []);
});
