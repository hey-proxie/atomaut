// @ts-check
/** Enrolment: the recording cut into lines, and the voiceprint made of the sentences among them. The embedder is a stand-in that tells two voices by their loudness. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join as joinPath } from "node:path";
import { test } from "node:test";

test("the voice:enrol command, run as a program, gets as far as fetching the model: every constant it needs is set before it runs (it once stopped at once on RECORDERS)", () => {
  const stateDirectory = mkdtempSync(joinPath(tmpdir(), "voice-enrol-command-"));
  const offline = "data:text/javascript,globalThis.fetch=()=>Promise.reject(new Error('offline in this test'))";
  const run = spawnSync(process.execPath, ["--import", offline, new URL("enrol-command.ts", import.meta.url).pathname, "--helper", "--state-dir", stateDirectory], { encoding: "utf8", timeout: 30_000 });
  rmSync(stateDirectory, { recursive: true, force: true });
  assert.doesNotMatch(run.stderr, /before initialization/);
  assert.match(run.stderr, /offline in this test/);
  assert.equal(run.status, 1);
});

/** A preload that refuses the model's download, saying which state directory the program was handed. */
const offlineSaying = "data:text/javascript,globalThis.fetch=()=>Promise.reject(new Error('offline with state '+process.env.ATOMAUT_STATE_DIR))";

/** An environment whose home is `home` and that holds no state directory. */
function environmentAt(home: string): NodeJS.ProcessEnv {
  const environment: NodeJS.ProcessEnv = { ...process.env, HOME: home };
  delete environment.ATOMAUT_STATE_DIR;
  return environment;
}

test("HEY-600: the program run with neither --state-dir nor ATOMAUT_STATE_DIR refuses with exit 2, naming both", () => {
  const home = mkdtempSync(joinPath(tmpdir(), "voice-enrol-command-"));
  const run = spawnSync(process.execPath, [new URL("enrol-command.ts", import.meta.url).pathname], { encoding: "utf8", env: environmentAt(home), timeout: 30_000 });
  rmSync(home, { recursive: true, force: true });
  assert.match(run.stderr, /--state-dir <dir>, or set ATOMAUT_STATE_DIR/);
  assert.equal(run.status, 2);
});

test("HEY-600: `atomaut voice:enrol` hands the program the state directory the host file declares", () => {
  const home = mkdtempSync(joinPath(tmpdir(), "voice-enrol-command-"));
  const declared = joinPath(home, "declared");
  const host = joinPath(home, "host.json");
  writeFileSync(host, JSON.stringify({ stateDir: declared }));
  const bin = new URL("../../../src/bin.ts", import.meta.url).pathname;
  const run = spawnSync(process.execPath, [bin, "voice:enrol", "--helper"], { encoding: "utf8", env: { ...environmentAt(home), ATOMAUT_HOST: host, NODE_OPTIONS: `--import "${offlineSaying}"` }, timeout: 30_000 });
  rmSync(home, { recursive: true, force: true });
  assert.ok(run.stderr.includes(`offline with state ${declared}`), run.stderr);
});
