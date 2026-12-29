import assert from "node:assert/strict";
import { test } from "node:test";

import { executablesOf } from "./run-command.ts";

test("the executables of a command line: segments, `VAR=` prefixes, builtins skipped, and the inside of `bash -c`", () => {
  assert.deepEqual(executablesOf("cd ~/x && A=1 B=2 npx rstest run f.ts | tee out.txt"), ["npx", "tee"]);
  assert.deepEqual(executablesOf("bash -c 'cd ~/x && pnpm test; node -e \"1\"'"), ["bash", "pnpm", "node"]);
  assert.deepEqual(executablesOf("echo 'a && b' && node x.js"), ["node"], "an operator inside a quote does not split");
});
