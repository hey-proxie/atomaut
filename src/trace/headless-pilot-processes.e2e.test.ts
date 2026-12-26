/**
 * THE CONTRACT OF `headless-pilot-processes.test.support.ts`: one list of starts, made with real programs and with the in-memory ones, and answered alike in what the pilot reads.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Spawn } from "./headless-pilot.types.ts";
import { CLAUDE_VERSION } from "./headless-pilot.test.support.ts";
import { memoryProcesses } from "./headless-pilot-processes.test.support.ts";

const ROOT = mkdtempSync(join(tmpdir(), "headless-pilot-processes-"));
after(() => rmSync(ROOT, { recursive: true, force: true }));

const CLAUDE = join(ROOT, "claude");

/** What the pilot reads of each start `spawn` makes in `cwd`: the exit status, what was printed and whether it could not start at all. */
function answersOf(spawn: Spawn, cwd: string) {
  const asked: [string, string[]][] = [[CLAUDE, ["--version"]], [join(ROOT, "no-such-claude"), ["--version"]], ["bash", ["-c", "test -f there"]], ["bash", ["-c", "test -f not-there"]]];
  return asked.map(([command, arguments_]) => {
    const ran = spawn(command, arguments_, { cwd, encoding: "utf8" });
    return { status: ran.status, stdout: ran.stdout ?? "", couldNotStart: ran.error !== undefined };
  });
}

test("the in-memory processes answer what the pilot starts as real programs do", () => {
  writeFileSync(CLAUDE, `#!/bin/sh\necho '${CLAUDE_VERSION}'\n`);
  chmodSync(CLAUDE, 0o755);
  mkdirSync(join(ROOT, "tree"));
  writeFileSync(join(ROOT, "tree", "there"), "");
  const memory = memoryProcesses({ claudeBin: CLAUDE, configDir: join(ROOT, "config"), play: () => ({ subtype: "success", accept: "pass", exit: 0 }) });
  assert.deepEqual(answersOf(memory.spawn, join(ROOT, "tree")), answersOf(spawnSync, join(ROOT, "tree")));
});

test("they refuse a command they do not know, by name", () => {
  const memory = memoryProcesses({ claudeBin: CLAUDE, configDir: ROOT, play: () => ({ subtype: "success", accept: "pass", exit: 0 }) });
  assert.throws(() => memory.spawn("bash", ["-c", "rm -rf x"], { cwd: ROOT, encoding: "utf8" }), /does not know `bash -c rm -rf x`/);
});
