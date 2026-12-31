import assert from "node:assert/strict";
import { test } from "node:test";

import { exitCodeOf } from "../lib/processes/command-end.ts";
import { asProgram, inProcess } from "../lib/stand-ins/in-process-command.test.support.ts";
import { main } from "./mark-primary-checkout-program.ts";

test("--set and --unset together are refused with exit 2, on stderr alone", async () => {
  const entry = new URL("mark-primary-checkout.ts", import.meta.url);
  const ran = await inProcess(asProgram(entry, ["--set", "--unset"], () => exitCodeOf(main)));
  assert.deepEqual(ran, { status: 2, stdout: "", stderr: "mark-primary-checkout: --set and --unset together say nothing. Pick one.\n" });
});
