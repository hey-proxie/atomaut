import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { afterEach, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { asProgram, inProcess } from "../../lib/stand-ins/in-process-command.test.support.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { EXIT } from "../../trunk/trunk-sweep.ts";
import { main } from "../../trunk/trunk-sweep.ts";
import type { CommandError, CommandFailure, CommandRun } from "./trunk-sweep.e2e.types.ts";

afterEach(() => forgetActivation());

const SCRIPT = fileURLToPath(new URL("../../commands/trunk/trunk-sweep-cli.ts", import.meta.url));

function failureOf(run: CommandRun): CommandFailure {
  try {
    run();
    return { threw: false };
  } catch (error) {
    const thrown = error as CommandError;
    return { threw: true, status: thrown.status, stderr: thrown.stderr };
  }
}

test("trunk-sweep.ts refuses an unknown flag rather than silently ignoring it", async () => {
  const run = await inProcess(asProgram(pathToFileURL(SCRIPT), ["--bogus"], () => main()));
  assert.equal(run.status, 2);
  assert.match(run.stderr, /unknown flag --bogus/);
});

test("trunk-sweep.ts refuses to run without GITHUB_REPOSITORY -- CANNOT ASK, never a guessed repo", () => {
  const environment = { ...process.env };
  delete environment.GITHUB_REPOSITORY;
  const failure = failureOf(() => execFileSync("node", [SCRIPT], { encoding: "utf8", stdio: "pipe", env: environment }));
  assert.equal(failure.status, EXIT.CANNOT_ASK);
  assert.match(String(failure.stderr), /GITHUB_REPOSITORY is unset/);
  assert.ok(failure.threw);
});
