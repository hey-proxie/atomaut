import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { EXIT } from "../trunk/trunk-sweep.ts";
import { forgetActivation } from "../plugins/active.ts";
import { asProgram, inProcess } from "../lib/in-process-command.test.support.ts";
import { main } from "../trunk/trunk-sweep.ts";

afterEach(() => forgetActivation());

const SCRIPT = fileURLToPath(new URL("../trunk/trunk-sweep.ts", import.meta.url));

function failureOf(run: () => void): { threw: boolean; status?: number; stderr?: string } {
  try {
    run();
    return { threw: false };
  } catch (cause) {
    const err = cause as { status?: number, stderr?: string };
    return { threw: true, status: err.status, stderr: err.stderr };
  }
}

test("trunk-sweep.ts refuses an unknown flag rather than silently ignoring it", async () => {
  const run = await inProcess(asProgram(pathToFileURL(SCRIPT), ["--bogus"], () => main()));
  assert.equal(run.status, 2);
  assert.match(run.stderr, /unknown flag --bogus/);
});

test("trunk-sweep.ts refuses to run without GITHUB_REPOSITORY -- CANNOT ASK, never a guessed repo", () => {
  const env = { ...process.env };
  delete env.GITHUB_REPOSITORY;
  const failure = failureOf(() => execFileSync("node", [SCRIPT], { encoding: "utf8", stdio: "pipe", env }));
  assert.equal(failure.status, EXIT.CANNOT_ASK);
  assert.match(String(failure.stderr), /GITHUB_REPOSITORY is unset/);
  assert.ok(failure.threw);
});
