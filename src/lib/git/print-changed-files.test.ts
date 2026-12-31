import assert from "node:assert/strict";
import { test } from "node:test";

import { exitCodeOf } from "../processes/command-end.ts";
import { inProcess } from "../stand-ins/in-process-command.test.support.ts";
import { printChangedFiles } from "./print-changed-files.ts";

test("no range at all prints the usage on stderr and ends with 2", async () => {
  const ran = await inProcess(() => exitCodeOf(() => printChangedFiles([])));
  assert.deepEqual(ran, { status: 2, stdout: "", stderr: "usage: node packages/guards/src/changed-files.ts <range...> [-- <pathspec...>]\n" });
});
