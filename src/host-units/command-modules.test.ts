// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- reads the tool's own command table and scripts
import { test } from "node:test";
import assert from "node:assert/strict";
import { commandModules } from "./command-modules.ts";

test("HEY-428: a module its thin script imports with `await import` is still that command's module", () => {
  assert.equal(commandModules().get("src/host-units/host-check-run.ts")?.script, "src/commands/host-units-cli.ts");
});
