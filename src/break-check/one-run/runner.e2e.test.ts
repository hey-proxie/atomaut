/** HEY-533: a run in a scope is told to the watch over the copies, seen by a `systemd-run` that only runs what it is given */
import assert from "node:assert/strict";
import { chmodSync, mkdirSync } from "node:fs";
import { delimiter, join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { written } from "../break-check.e2e.test.support.ts";
import type { ScopeWatch } from "../copies/copy-watch.types.ts";
import type { CopyKind } from "../host-share/held-cores.types.ts";
import { restoreAfterEach } from "../own-forms.e2e.test.support.ts";
import type { KilledRun } from "./runner.e2e.test.types.ts";
import { runnerOf } from "./runner.ts";

restoreAfterEach("PATH");

const ENDED_BY = (result: string): string => `ActiveState=failed\nResult=${result}\nMemoryPeak=100\nMemoryMax=100\n`;

/** One run of job `job`, of 1 job at the start, whose command is killed in a scope that ended by `result`, watched by a watch that finds the host `isCrowded`: how it ended, what the watch was told and the kind of part taken. */
async function killedRun({ result, isCrowded = true, job = 0 }: KilledRun) {
  const directory = temporaryDirectory("runner-watched-");
  written(directory, { "systemd-run": '#!/bin/sh\nwhile [ "$1" != "--" ]; do shift; done\nshift\nexec "$@"\n' });
  chmodSync(join(directory, "systemd-run"), 0o755);
  process.env.PATH = `${directory}${delimiter}${process.env.PATH}`;
  for (const name of ["job-0", "job-1", "copy-0"]) mkdirSync(join(directory, name));
  const told: unknown[] = [];
  const kinds: Array<CopyKind | undefined> = [];
  const watch: ScopeWatch = {
    started: (scope, files) => void told.push(["started", scope, files]),
    ended: (scope, ending) => (told.push(["ended", scope, ending]), { isCrowded }),
  };
  const copies = [join(directory, "copy-0")];
  const run = runnerOf({
    directory, copies, watch, selection: { command: ["sh", "-c", "kill -9 $$"], bailArguments: [], reportName: "", files: {} }, isolations: [[], []], folder: "", memoryBytes: 100,
    takePart: async (kind) => (kinds.push(kind), { quotaPercent: 100, told: {}, release: () => {} }), scopeName: () => "one.scope", control: { systemctl: async (words) => (words[0] === "show" ? ENDED_BY(result) : "") }, signal: new AbortController().signal,
  });
  copies[job] = copies[0];
  const end = await run({ job, files: ["a.test.ts"], fault: null, timeLimitMs: null, bail: false });
  return { end, told, kinds };
}

test("HEY-533: the watch is told of a run's scope as it starts and ends, and a time limit on a crowded host says so", async () => {
  const { end, told, kinds } = await killedRun({ result: "timeout" });
  assert.deepEqual([end.stopped, end.isCrowded, kinds], ["time", true, ["first"]]);
  assert.deepEqual(told, [["started", "one.scope", ["a.test.ts"]], ["ended", "one.scope", { isMemoryStopped: false }]]);
});

test("HEY-533: a time limit on a host that was not crowded says nothing of it, and nor does a memory limit, which the watch is told of", async () => {
  const calm = await killedRun({ result: "timeout", isCrowded: false });
  assert.equal(calm.end.isCrowded, undefined);
  const { end, told } = await killedRun({ result: "oom-kill" });
  assert.deepEqual([end.stopped, end.isCrowded, told.at(-1)], ["memory", undefined, ["ended", "one.scope", { isMemoryStopped: true }]]);
});

test("HEY-533: a run of a job beyond the first ones takes a further copy's part", async () => {
  const { kinds } = await killedRun({ result: "timeout", job: 1 });
  assert.deepEqual(kinds, ["further"]);
});
