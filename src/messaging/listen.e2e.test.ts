/** The entry `listen.ts` as it is started. It says its version while it loads, which asks git, so this is no unit test. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { asProgram, inProcess } from "../lib/stand-ins/in-process-command.test.support.ts";
import { directoryWithoutProject, EXIT } from "./listen/listen-fixture.test.support.ts";

test("the entry point hands main the command line (a11ign/agent-org#513), so the flag test above is of the program that runs", async () => {
  const entry = new URL("listen.ts", import.meta.url);
  const nowhere = { HOME: directoryWithoutProject(), ATOMAUT_HOST: "" };
  const ran = await inProcess(asProgram(entry, ["--no-such-flag"], async () => { await import("./listen.ts"); }), nowhere);
  assert.equal(ran.status, EXIT.refused);
  assert.match(ran.stderr, /no-such-flag/);
});
