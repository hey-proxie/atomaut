/** How a start line of ours is read from a unit, a workflow, a launcher or a package script. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { startedFiles } from "./started-files.test.support.ts";

test("a start line is read past node's options and the folder before our path, and a comment is not one", () => {
  assert.deepEqual(startedFiles("ExecStart=%h/.local/bin/node --import=./src/lib/crash-exit.ts packages/agent-org/src/work-tick.ts --apply"), ["src/work-tick.ts"]);
  assert.deepEqual(startedFiles('  node "$GITHUB_WORKSPACE/src/bin.ts" outside-nightly'), ["src/bin.ts"]);
  assert.deepEqual(startedFiles("  run: node .github/scripts/leak-scan.ts"), [".github/scripts/leak-scan.ts"]);
  assert.deepEqual(startedFiles("# node src/work-tick.ts"), []);
});
