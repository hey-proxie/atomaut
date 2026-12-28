import assert from "node:assert/strict";
import { test } from "node:test";

import { runProgram } from "./plugin-install.ts";

test("A11-184: a program run through runProgram sees the env it is given on top of this process's, and none when it is given none", () => {
  const probe = ["-c", "printf %s \"$A11_184_PROBE\""];
  assert.equal(runProgram("sh", probe, { A11_184_PROBE: "bun-first" }).stdout, "bun-first");
  assert.equal(runProgram("sh", probe).stdout, "");
  assert.equal(runProgram("sh", ["-c", "printf %s \"$HOME\""], { A11_184_PROBE: "x" }).stdout, process.env.HOME ?? "", "the rest of this process's env is kept");
});
