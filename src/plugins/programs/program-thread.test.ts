import assert from "node:assert/strict";
import { after, test } from "node:test";

import { programStarts } from "../../ticket-mode/board-use/program-count.ts";
import { askProgramThread, startProgramThread, stopProgramThread } from "./program-thread.ts";
import { realExecAsync } from "./real-seams.ts";

after(stopProgramThread);

const script = (code: string): string[] => ["-e", code];

const NUL_BYTE = String.fromCodePoint(0);

test("HEY-490: a program run on the program thread answers as one run here: its output, its status, its input, its environment", async () => {
  startProgramThread();
  const answer = await realExecAsync(process.execPath, script('process.stdin.pipe(process.stdout); process.stderr.write(process.env.MARK); process.exitCode = 3'), { input: "in", env: { MARK: "mine" } });
  assert.deepEqual(answer, { status: 3, stdout: "in", stderr: "mine" });
});

test("HEY-490: a program cut at its bound, ended by its signal or missing says so as one run here does", async () => {
  startProgramThread();
  const cut = await realExecAsync(process.execPath, script("setInterval(() => {}, 1000)"), { timeoutMs: 100 });
  assert.match(cut.spawnError ?? "", /ETIMEDOUT/);
  const missing = await realExecAsync("no-such-program-490", []);
  assert.equal(missing.status, null);
  assert.match(missing.spawnError ?? "", /ENOENT/);
  const controller = new AbortController();
  const aborted = askProgramThread({ file: process.execPath, commandArguments: script("setInterval(() => {}, 1000)"), options: { encoding: "utf8" } }, controller.signal);
  controller.abort();
  const answer = await aborted;
  assert.notEqual(answer.error, null);
});

test("HEY-490: arguments that cannot be passed to a program fail that program alone, and the thread runs the next", async () => {
  startProgramThread();
  const running = realExecAsync(process.execPath, script("setTimeout(() => process.stdout.write('on'), 300)"));
  const refused = await realExecAsync(process.execPath, [NUL_BYTE]);
  assert.match(refused.spawnError ?? "", /null bytes/);
  const answer = await running;
  assert.equal(answer.stdout, "on");
});

test("HEY-677: a program asked of the program thread is counted where it is asked", async () => {
  startProgramThread();
  const missing = "/no-such-folder-677/git";
  await realExecAsync(missing, ["ls-tree", "HEAD"]);
  assert.equal(programStarts()["git ls-tree"], 1);
});
