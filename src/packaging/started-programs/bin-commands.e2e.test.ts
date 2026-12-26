// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
/** `atomaut` started as a program: that it refuses where there is no project, and that it hands a command's flags to its program. The other cases run in process, in `bin-commands.test.ts`. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { assertRefusesAndListsCommands, declareVoice, REFUSED } from "./bin-commands.test.support.ts";
import type { DirectoryPreparation } from "./bin-commands.types.ts";

const BIN = fileURLToPath(new URL("../../bin.ts", import.meta.url));

/**
 * What `atomaut` does when started in a new directory.
 * @param argv what follows `atomaut`
 * @param prepare fills the directory before the start
 */
function started(argv: readonly string[], prepare: DirectoryPreparation = () => {}) {
  const directory = mkdtempSync(join(tmpdir(), "bin-commands-"));
  try {
    prepare(directory);
    return spawnSync(process.execPath, [BIN, ...argv], { cwd: directory, encoding: "utf8", env: { ...process.env, ATOMAUT_HOST: "" } });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test("(c) started as a program in a directory that holds no project, `atomaut` loads nothing that needs one and refuses an unknown name", () => {
  assertRefusesAndListsCommands(started(["no-such-command"]), /`no-such-command` is not a command/);
});

test("HEY-85: `messaging:check` REFUSES a mistyped flag, and does not check the current directory in its place", () => {
  const run = started(["messaging:check", "--rot=/elsewhere"], declareVoice);
  assert.equal(run.status, REFUSED, run.stdout);
  assert.match(run.stderr, /atomaut messaging:check: unknown flag --rot\b.*did you mean --root/);
  assert.equal(run.stdout, "", "a refusal ran the check");
});
