// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- every run is of a made-up repository's own small runner; the only scopes ended are the ones these tests start
/** HEY-439: `break-check` over a made-up repository, whose faults never end: stopped by the watch, and stopped from outside */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { assertBothStopped, copiesLeft, EMPTY, ENDLESS, isRunning, repository } from "./break-check.e2e.test.support.ts";

const BIN = fileURLToPath(new URL("../bin.ts", import.meta.url));

test("HEY-439: two faults that never end are each stopped by their own limit and caught, with no scope to hold them", async () => {
  const report = await assertBothStopped(repository(EMPTY, ENDLESS), async () => false);
  assert.match(report, /No systemd scope can be made here/);
});

test("HEY-439: a stopped run leaves no copy and no process", async () => {
  const root = repository(EMPTY, ENDLESS);
  const mark = join(root, "..", `${root.split("/").at(-1)}.pid`);
  const environment = { ...process.env, ATOMAUT_BUDGET_JOBS: "1", MARK: mark, CHECK_MS: "4000" };
  const child = spawn(process.execPath, [BIN, "break-check", "--base", "HEAD"], { cwd: root, env: environment, stdio: "ignore" });
  const exit = new Promise<number | null>((done) => child.once("exit", (code) => done(code)));
  while (!existsSync(mark)) {
    assert.equal(child.exitCode, null, "break-check ended before its endless fault ran");
    await sleep(100);
  }
  child.kill("SIGTERM");
  assert.equal(await exit, 130);
  const endless = Number(readFileSync(mark, "utf8"));
  assert.equal(isRunning(endless), false);
  assert.deepEqual(copiesLeft(), []);
  assert.equal(readFileSync(join(root, "src/loops.ts"), "utf8"), ENDLESS["src/loops.ts"]);
  rmSync(mark);
});
