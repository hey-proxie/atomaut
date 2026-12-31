import assert from "node:assert/strict";
import { test } from "node:test";

import { exitCodeOf } from "../lib/processes/command-end.ts";
import { asProgram, inProcess } from "../lib/stand-ins/in-process-command.test.support.ts";
import { main } from "./close-rows-for-merged-pr.ts";

test("a close run with no repository and no pull request number says CANNOT ASK and ends with 2", async () => {
  const entry = new URL("../commands/close-rows-for-merged-pr-cli.ts", import.meta.url);
  const ran = await inProcess(asProgram(entry, [], () => exitCodeOf(main)), { GITHUB_REPOSITORY: undefined });
  assert.equal(ran.status, 2, ran.stderr);
  assert.match(ran.stderr, /^CANNOT ASK: need GITHUB_REPOSITORY and a PR number\./);
  assert.equal(ran.stdout, "");
});
