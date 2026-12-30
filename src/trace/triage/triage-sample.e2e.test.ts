/** `triage-sample.ts` starts as a program and reads its own arguments; what it does with them is `triage-sample.test.ts`'s. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { inProcess } from "../../lib/stand-ins/in-process-command.test.support.ts";
import { main } from "./triage-sample-program.ts";
import { renderPrompt } from "./triage-sample-program/sheet.ts";
import { loadLabels } from "./triage-sample-program/wake-labels.ts";

const SCRIPT = fileURLToPath(new URL("triage-sample.ts", import.meta.url));
const run = (...arguments_: string[]) => spawnSync(process.execPath, [SCRIPT, ...arguments_], { encoding: "utf8" });

test("run as a program it prints the prompt and exits 0, and refuses with its usage and exit 1", async () => {
  const prompt = await inProcess(() => main(["--prompt"]));
  assert.deepEqual([prompt.status, prompt.stdout], [0, renderPrompt(loadLabels())], prompt.stderr);
  const refused = run("--score");
  assert.deepEqual([refused.status, refused.stdout], [1, ""]);
  assert.match(refused.stderr, /usage: node src\/trace\/triage\/triage-sample\.ts --seed/);
});
