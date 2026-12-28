/** HEY-497: the status line script of a run's settings, run by a shell as Claude Code runs it */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { LIMITS_FILE, LIMITS_STAMP, statusLineSetting } from "./status-line.ts";

/** Runs the settings' own command of the folder `directory` with `input`, and says what it did. */
function statusLine(directory: string, input: string) {
  const { status, stdout, stderr } = spawnSync("sh", ["-c", statusLineSetting(directory).command], { input, encoding: "utf8" });
  return { status, stdout, stderr };
}

const QUIET = { status: 0, stdout: "", stderr: "" };
const text = (used: number): string => JSON.stringify({ rate_limits: { five_hour: { used_percentage: used, resets_at: 1 } } });

test("it keeps a text that holds the allowance, for its owner alone, at most once a minute, and prints nothing", () => {
  const directory = temporaryDirectory("status line's-");
  const file = join(directory, LIMITS_FILE);
  const kept = () => readFileSync(file, "utf8");
  assert.deepEqual(statusLine(directory, '{"cost":{}}'), QUIET);
  assert.equal(existsSync(file), false, "a text with no allowance writes nothing");
  assert.deepEqual(statusLine(directory, text(1)), QUIET);
  assert.equal(kept(), `${text(1)}\n`);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(statusLine(directory, text(2)), QUIET);
  assert.equal(kept(), `${text(1)}\n`, "a second text within the minute is left");
  writeFileSync(`${file}.at`, `${Math.floor(Date.now() / 1000) - 60}\n`);
  assert.deepEqual(statusLine(directory, text(3)), QUIET);
  assert.equal(kept(), `${text(3)}\n`);
  writeFileSync(`${file}.at`, "junk\n");
  assert.deepEqual(statusLine(directory, text(4)), QUIET);
  assert.equal(kept(), `${text(4)}\n`, "a stamp that is no number does not stop it");
  assert.deepEqual(readdirSync(directory).toSorted((one, two) => one.localeCompare(two)), [LIMITS_FILE, LIMITS_STAMP], "no temporary file stays");
});

test("a folder it cannot write to fails nothing and prints nothing", () => {
  const gone = join(temporaryDirectory("status-"), "gone");
  assert.deepEqual(statusLine(gone, text(1)), QUIET);
});
