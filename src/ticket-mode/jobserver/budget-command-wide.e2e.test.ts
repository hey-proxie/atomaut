/** HEY-528: `--wide` from a shell, which only the program itself can show */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { runNode } from "../../lib/stand-ins/canary-run-fixture.ts";
import type { CanaryShell } from "../../lib/stand-ins/canary-run-fixture.types.ts";

test("HEY-528: a shell takes --wide as a flag of budget's own", () => {
  const cli = fileURLToPath(new URL("../../commands/ticket-mode/jobserver/budget-cli.ts", import.meta.url));
  const { status, output } = runNode({ env: process.env } as CanaryShell, process.cwd(), [cli, "run", "--wide"]);
  assert.equal(status, 2);
  assert.match(output, /run needs --name/);
});
