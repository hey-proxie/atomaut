import assert from "node:assert/strict";
import { test } from "node:test";

import { commandModules } from "./command-modules.ts";

test("HEY-428: a module its thin script imports with `await import` is still that command's module", () => {
  assert.equal(commandModules().get("src/host-units/host-check-run.ts")?.script, "src/commands/host-units-cli.ts");
});
