/**
 * What the sweep does with a record it finds: the crashed run's folders go, and a process that only has a recorded group's number is left alone.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { processStart } from "../../messaging/listen/listener-lock.ts";
import { runsDirectory, sweepCrashedRuns } from "./leftovers.ts";

test("a run whose command is still going keeps its folders and its record", () => {
  const root = temporaryDirectory("atomaut-test-sweep-");
  const command = spawn("sleep", ["60"], { stdio: "ignore" });
  after(() => command.kill("SIGKILL"));
  const work = join(root, "atomaut-eval-work");
  mkdirSync(work);
  const record = join(runsDirectory(root), "run-1-1");
  mkdirSync(record, { recursive: true });
  writeFileSync(join(record, "live.json"), JSON.stringify({ pid: command.pid, start: processStart(command.pid as number), folders: [work], groups: [] }));
  assert.deepEqual([sweepCrashedRuns(root), existsSync(work)], [[], true]);
});

test("a recorded group whose number another process has now is not ended, and a folder that is no run's work folder is kept", () => {
  const root = temporaryDirectory("atomaut-test-sweep-");
  const bystander = spawn("sleep", ["60"], { detached: true, stdio: "ignore" });
  after(() => bystander.kill("SIGKILL"));
  const [work, other] = [join(root, "atomaut-eval-work"), join(root, "a-checkout")];
  for (const folder of [work, other]) mkdirSync(folder);
  const record = join(runsDirectory(root), "run-1-1");
  mkdirSync(record, { recursive: true });
  const gone = { pid: bystander.pid, start: "another start", folders: [work, other], groups: [{ pgid: bystander.pid, start: "another start" }] };
  writeFileSync(join(record, "live.json"), JSON.stringify(gone));
  assert.deepEqual(sweepCrashedRuns(root), ["removed what the crashed run run-1-1 left"]);
  assert.deepEqual([existsSync(work), existsSync(other), readdirSync(runsDirectory(root))], [false, true, []]);
  assert.equal(process.kill(bystander.pid as number, 0), true);
});
