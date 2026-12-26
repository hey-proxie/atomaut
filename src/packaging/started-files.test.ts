/** How a start line of ours is read from a unit, a workflow, a launcher or a package script, and how `host:check` tells a module from a program by its text. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { startsItself } from "../lib/starts-itself.ts";
import { startedFiles } from "./started-files.test.support.ts";

test("a start line is read past node's options and the folder before our path, and a comment is not one", () => {
  assert.deepEqual(startedFiles("ExecStart=%h/.local/bin/node --import=./src/lib/crash-exit.ts packages/agent-org/src/work-tick.ts --apply"), ["src/work-tick.ts"]);
  assert.deepEqual(startedFiles('  node "$GITHUB_WORKSPACE/src/bin.ts" outside-nightly'), ["src/bin.ts"]);
  assert.deepEqual(startedFiles("  run: node .github/scripts/leak-scan.ts"), [".github/scripts/leak-scan.ts"]);
  assert.deepEqual(startedFiles("# node src/work-tick.ts"), []);
});

test("a module does nothing when started, and a script or a file with a top-level statement does", () => {
  assert.equal(startsItself("import { x } from \"./x.ts\";\nexport function main() {\n  x();\n}\n"), false);
  assert.equal(startsItself("#!/usr/bin/env node\nimport \"./x.ts\";\n"), true);
  assert.equal(startsItself("export const main = () => 1;\nif (import.meta.main) main();\n"), true);
  assert.equal(startsItself("import { main } from \"./main.ts\";\nmain();\n"), true);
});
