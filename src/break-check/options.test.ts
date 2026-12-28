/** HEY-439: what break-check is asked, and what it refuses */
import assert from "node:assert/strict";
import { test } from "node:test";

import { optionsOf } from "./options.ts";

const minutesOf = (argv: readonly string[]): number | null => {
  const options = optionsOf(argv);
  return typeof options === "string" ? null : options.minutes;
};

test("HEY-439: a memory limit that is no size above 0 is refused", () => {
  for (const memory of ["0", "much"]) assert.equal(optionsOf(["--memory", memory]), "--memory must be a size, such as 4G or 512M");
});

test("HEY-489: everything after the first `--` is the command; it or a faults file gives 20 minutes, the selector alone 5", () => {
  const command = optionsOf(["--memory", "1G", "--", "node", "--test", "--", "--fresh"]);
  assert.ok(typeof command !== "string");
  assert.deepEqual([command.command, command.minutes, command.isFresh], [["node", "--test", "--", "--fresh"], 20, false]);
  const minutes = [["--faults", "f.json"], [], ["--faults", "f.json", "--minutes", "2"]].map((argv) => minutesOf(argv));
  assert.deepEqual(minutes, [20, 5, 2]);
  assert.equal(optionsOf(["--"]), "`--` needs the test command after it");
  assert.equal(optionsOf(["--report", "X"]), "--report needs a test command after `--`");
});
