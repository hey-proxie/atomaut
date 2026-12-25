// @ts-check
/** Enrolment: the recording cut into lines, and the voiceprint made of the sentences among them. The embedder is a stand-in that tells two voices by their loudness. */
import { spawnSync } from "node:child_process";
import { mkdtempSync as makeTemp, rmSync } from "node:fs";
import { tmpdir as osTmp } from "node:os";
import { join as joinPath } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";

test("the voice:enrol command, run as a program, gets as far as fetching the model: every constant it needs is set before it runs (it once stopped at once on RECORDERS)", () => {
  const stateDir = makeTemp(joinPath(osTmp(), "voice-enrol-command-"));
  const offline = "data:text/javascript,globalThis.fetch=()=>Promise.reject(new Error('offline in this test'))";
  const run = spawnSync(process.execPath, ["--import", offline, new URL("./enrol-command.ts", import.meta.url).pathname, "--helper", "--state-dir", stateDir], { encoding: "utf8", timeout: 30_000 });
  rmSync(stateDir, { recursive: true, force: true });
  assert.doesNotMatch(run.stderr, /before initialization/);
  assert.match(run.stderr, /offline in this test/);
  assert.equal(run.status, 1);
});
