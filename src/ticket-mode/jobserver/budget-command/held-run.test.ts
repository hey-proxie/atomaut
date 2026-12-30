// @ts-check
/** HEY-294: what is said of a run's command that nothing holds to memory */
import assert from "node:assert/strict";
import { test } from "node:test";

import { RUN_UNIT_ENV } from "../../run-scope/scope.ts";
import { command } from "../budget-command.test.support.ts";
import { main } from "../budget-command.ts";
import { UNIT_A } from "../desk.test.support.ts";
import type { CommandDependencies } from "../index.types.ts";
import { ranOn } from "./budget-hosts.test.support.ts";

test("HEY-294: a run's command that gets no scope is said to run without a cap", async () => {
  const unscoped = await ranOn({ scopes: false });
  assert.ok(unscoped.err.includes("budget: suite gets no scope here, so it runs without a memory cap"));
  const personal = await ranOn({ env: { [RUN_UNIT_ENV]: "" } });
  assert.ok(personal.err.every((line) => !line.includes("cap")));
});

test("HEY-294: where systemd makes a scope but refuses a cap on it, the command keeps its scope, runs uncapped and is said to", async () => {
  const made = await command();
  const dependencies: CommandDependencies = { ...made.deps, canScope: async (properties) => properties.length === 0 };
  assert.equal(await main(["run", "--name=suite", "--", "make"], dependencies), 0);
  assert.deepEqual(made.ran[0].argv.filter((argument) => argument.startsWith("--unit=") || argument.startsWith("Memory") || argument.startsWith("OOMPolicy")), [`--unit=${UNIT_A}-cmd-771.scope`]);
  assert.ok(made.err.includes("budget: suite gets no memory cap here: systemd-run refuses one"));
});
