/** The restart of the long-running units after a move. */

import assert from "node:assert/strict";
import { test } from "node:test";

import type { CapturedLines } from "../update-tool.types.ts";
import { restartLongRunning } from "./long-running-restart.ts";

test("#3443: a move restarts each long-running unit with `try-restart`; an uninstalled one is a line, and a failure is SAID and does not stop the rest", () => {
  const lines: CapturedLines = { log: [], error: [] };
  const out = { log: (line: string) => { lines.log.push(line); }, error: (line: string) => { lines.error.push(line); } };
  const asked: string[][] = [];
  const exec = (file: string, commandArguments: string[]) => {
    asked.push([file, ...commandArguments]);
    if (commandArguments.at(-1) === "gone.service") throw Object.assign(new Error("Unit gone.service not found."), { status: 5 });
    if (commandArguments.at(-1) === "broken.service") throw Object.assign(new Error("Failed to connect to bus"), { status: 1 });
  };
  restartLongRunning(["listen.service", "gone.service", "broken.service", "after.service"], { exec, out });
  assert.deepEqual(asked.map((call) => call.slice(0, 3)), Array.from({ length: 4 }, () => ["systemctl", "--user", "try-restart"]), "every unit is asked, the failure not ending the walk");
  assert.deepEqual(asked.map((call) => call.at(-1)), ["listen.service", "gone.service", "broken.service", "after.service"]);
  assert.deepEqual(lines.log.map((line) => line.split(" ", 1)[0] + " " + line.split(" ", 2)[1]), ["restarted listen.service", "gone.service is", "restarted after.service"]);
  assert.equal(lines.error.length, 1, "exactly the unit that failed is reported as a failure");
  assert.match(lines.error[0], /COULD NOT RESTART broken\.service.*PREVIOUS atomaut version/);
});
