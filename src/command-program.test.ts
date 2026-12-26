/** `src/command-program.ts` (HEY-80): the program of a command, as `bin.ts` would run it. */
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { commandProgram } from "./command-program.ts";

const SRC = fileURLToPath(new URL(".", import.meta.url));

test("the two programs row mode spawns resolve to files under src/", () => {
  for (const [name, program] of [["host:check", "commands/host-units-cli.ts"], ["messaging:selftest", "commands/messaging/selftest/selftest-cli.ts"]]) {
    assert.equal(commandProgram(name), `${SRC}${program}`);
    assert.ok(existsSync(commandProgram(name)), `${name} names a file that exists`);
  }
});

test("a name the command table does not hold throws, naming it", () => {
  assert.throws(() => commandProgram("host:chek"), /no atomaut command is named "host:chek"/);
  assert.throws(() => commandProgram("toString"), /no atomaut command is named "toString"/);
});
