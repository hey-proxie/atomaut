/**
 * EVERY FILE WE SHIP A START LINE FOR DOES SOMETHING WHEN IT IS STARTED. A unit, a workflow, a launcher or a package script that starts a module loads it,
 * does nothing and exits 0, which reads as a success. Each file is started for real; the command table's own programs are started by the `programs-start-*` files.
 */
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { test } from "node:test";

import { COMMANDS } from "../../commands.ts";
import { startEach } from "../programs-start/programs-start.test.support.ts";
import { ROOT, shippedStarts } from "./started-files.test.support.ts";

test("every file a shipped unit, workflow, launcher or package script starts does something when it is started", () => {
  const programs = new Set(Object.values(COMMANDS).map((program) => resolve(ROOT, "src", program)));
  const starts = shippedStarts().map((file) => resolve(ROOT, file));
  assert.ok(starts.length > 35, `the start lines are found: ${starts.length}`);
  const silent = startEach(starts.filter((file) => !programs.has(file))).filter(({ outcome }) => outcome !== "started");
  assert.deepEqual(silent, [], "name the script: src/commands.ts says which file starts each command");
});
