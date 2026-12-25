// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- every program is a stand-in that answers from a list; the install record is an in-memory file, and no `claude` or `gh` is run
import { test } from "node:test";
import assert from "node:assert/strict";
import { runProgram } from "./plugin-install.ts";

test("A11-184: a program run through runProgram sees the env it is given on top of this process's, and none when it is given none", () => {
  const probe = ["-c", "printf %s \"$A11_184_PROBE\""];
  assert.equal(runProgram("sh", probe, { A11_184_PROBE: "bun-first" }).stdout, "bun-first");
  assert.equal(runProgram("sh", probe).stdout, "");
  assert.equal(runProgram("sh", ["-c", "printf %s \"$HOME\""], { A11_184_PROBE: "x" }).stdout, process.env.HOME ?? "", "the rest of this process's env is kept");
});
