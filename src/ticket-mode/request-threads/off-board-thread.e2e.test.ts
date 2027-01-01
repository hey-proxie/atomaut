/**
 * What held the board thread on `agents` (HEY-660) is started on the program thread: this thread, standing for the board's, starts none of these programs itself.
 */
import assert from "node:assert/strict";
import { ChildProcess } from "node:child_process";
import { chmodSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { mock, test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { journalReader } from "../../monitoring/own-journal/reader.ts";
import { startProgramThread, stopProgramThread } from "../../plugins/programs/program-thread.ts";
import { realExecAsync } from "../../plugins/programs/real-seams.ts";
import { stateCall } from "../board-routes/host-route.ts";
import { liveScopeSeams } from "../run-scope/live.ts";
import { defaultGit } from "../worktree-ready/worktree.ts";
import type { Spawnable } from "./host-read-burst.preload.types.ts";
import type { Calls, GitFailure, StandInPaths } from "./off-board-thread.e2e.types.ts";

test("HEY-660: the state calls, the scope calls, git and the journal read are not started by the calling thread", { skip: process.platform !== "linux" }, async () => {
  const directory = temporaryDirectory("off-board-thread-");
  standIn(directory, "systemctl", "echo active");
  standIn(directory, "busctl", "echo 'no such unit' >&2; exit 1");
  standIn(directory, "journalctl", "exit 0");
  await assertNoneStartedHere(directory);
});

/** Makes the calls with the stand-ins of `directory` first on `PATH` and the program thread on, and asserts that this thread started nothing. */
async function assertNoneStartedHere(directory: string): Promise<void> {
  const path = process.env.PATH;
  const started = mock.method(ChildProcess.prototype as unknown as Spawnable, "spawn");
  await withStandIns({ standIns: `${directory}${delimiter}${path}`, path }, () => assertStartedElsewhere(directory));
  assert.equal(started.mock.callCount(), 0);
}

/** Runs `calls` with `standIns` as `PATH` and the program thread on, and puts `path` back. */
async function withStandIns({ standIns, path }: StandInPaths, calls: Calls): Promise<void> {
  try {
    await startAndCall(standIns, calls);
  } finally {
    await putBack(path);
  }
}

async function startAndCall(standIns: string, calls: Calls): Promise<void> {
  process.env.PATH = standIns;
  startProgramThread();
  await calls();
}

async function putBack(path: string | undefined): Promise<void> {
  process.env.PATH = path;
  await stopProgramThread();
}

/** Makes each call, in `directory`, and checks what it answers. */
async function assertStartedElsewhere(directory: string): Promise<void> {
  const state = await stateCall("systemctl", ["--user", "is-active", "x-test.service"], realExecAsync);
  assert.equal(state.stdout, "active\n");
  const { busctl, scopes } = liveScopeSeams();
  await assert.rejects(busctl(["status"]), /^Error: no such unit$/);
  assert.deepEqual(await scopes?.(), []);
  assert.match(await defaultGit(directory, ["--version"]), /^git version /);
  await assert.rejects(defaultGit(directory, ["rev-parse", "HEAD"]), (error: GitFailure) => error.code === 128 && error.stdout === "" && /not a git repository/.test(error.stderr ?? ""));
  await assertKeepsGitScrubbed(directory);
  const journal = await journalReader({ env: process.env }).read({ sinceMs: 0 });
  assert.deepEqual(journal.errors, []);
}

/** A `GIT_DIR` of this process does not reach `git`, as it did not before it was started elsewhere: `directory` is still no repository. */
async function assertKeepsGitScrubbed(directory: string): Promise<void> {
  await defaultGit(directory, ["init", "--quiet", "other"]);
  process.env.GIT_DIR = join(directory, "other", ".git");
  await assert.rejects(defaultGit(directory, ["rev-parse", "--git-dir"]), /not a git repository/);
  delete process.env.GIT_DIR;
}

function standIn(directory: string, program: string, body: string): void {
  writeFileSync(join(directory, program), `#!/bin/sh\n${body}\n`);
  chmodSync(join(directory, program), 0o755);
}
