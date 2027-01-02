import assert from "node:assert/strict";
import { test } from "node:test";

import { processesUnder } from "./processes.ts";

test("only processes that name a path under the folder are selected for ending, and never the one asking", () => {
  assert.deepEqual(processesUnder("/nothing-runs-under-this-folder"), []);
  const everyProcessWithAPath = processesUnder("");
  assert.equal(everyProcessWithAPath.includes(process.pid), false);
});
