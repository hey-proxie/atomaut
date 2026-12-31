/** HEY-577: a test run that a signal ended is red to whoever ran it through `budget run`, which never reads the output: it passes on 128 plus the signal's number. */
import assert from "node:assert/strict";

import { testEach } from "../../lib/test-each.ts";
import { command } from "./budget-command.test.support.ts";
import { main } from "./budget-command.ts";
import { liveDependencies } from "./live-dependencies.ts";

testEach("HEY-577: budget run around a command that a signal ended answers that it did not pass", [
  { name: "SIGTERM", signal: "TERM", code: 143 },
  { name: "SIGKILL", signal: "KILL", code: 137 },
], async ({ signal, code }) => {
  const made = await command({ scopes: false });
  assert.equal(await main(["run", "--name=probe", "--", "sh", "-c", `kill -${signal} $$`], { ...made.deps, run: liveDependencies().run }), code);
});
