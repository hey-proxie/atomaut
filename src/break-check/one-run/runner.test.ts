/** HEY-489: a fault is written only into the text it was placed in */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { written } from "../break-check.e2e.test.support.ts";
import { sourceHashOf } from "../source-hash.ts";
import { runnerOf } from "./runner.ts";

test("HEY-489: a file that changed since the fault was placed is not broken, and no test runs", async () => {
  const directory = temporaryDirectory("runner-");
  mkdirSync(join(directory, "job-0"));
  written(directory, { "copy-0/a.py": "added\none = 1\n" });
  const selection = { command: ["never"], bailArguments: [], reportName: "", files: {} };
  const run = runnerOf({ directory, copies: [join(directory, "copy-0")], selection, isolations: [[]], folder: "", takePart: async () => ({ quotaPercent: 100, told: {}, release: () => {} }), memoryBytes: 1, scopeName: null, control: { systemctl: async () => "" }, signal: new AbortController().signal });
  const fault = { file: "a.py", line: 1, words: "w", start: 0, end: 3, text: "two", sourceHash: sourceHashOf("one = 1\n") };
  const end = await run({ job: 0, files: [], fault, timeLimitMs: null, bail: false });
  assert.equal(end.stopped, "changed");
  assert.equal(readFileSync(join(directory, "copy-0/a.py"), "utf8"), "added\none = 1\n");
});

/** A runner whose copies have `quotas` in turn, over a signal that has ended, so no test starts: the time limit of each run after the first, and the quotas given back. */
async function limitsWith(quotas: readonly number[]) {
  const directory = temporaryDirectory("runner-");
  mkdirSync(join(directory, "job-0"));
  const left = [...quotas];
  const released: number[] = [];
  const takePart = async () => {
    const quotaPercent = present(left.shift(), "the next quota left to take");
    return { quotaPercent, told: {}, release: () => void released.push(quotaPercent) };
  };
  const ended = new AbortController();
  ended.abort();
  const selection = { command: ["never"], bailArguments: [], reportName: "", files: {} };
  const run = runnerOf({ directory, copies: [join(directory, "copy-0")], selection, isolations: [[]], folder: "", takePart, memoryBytes: 1, scopeName: null, control: { systemctl: async () => "" }, signal: ended.signal });
  const limits: Array<number | undefined> = [];
  const fault = { file: "a.py", line: 1, words: "w", start: 0, end: 3, text: "two" };
  written(directory, { "copy-0/a.py": "one = 1\n" });
  const unbroken = await run({ job: 0, files: ["t"], fault: null, timeLimitMs: null, bail: false });
  assert.equal(unbroken.timeLimitMs, undefined, "an unbroken run has no time limit");
  for (let count = 1; count < quotas.length; count++) {
    const end = await run({ job: 0, files: ["t"], fault, timeLimitMs: 3000, bail: false });
    limits.push(end.timeLimitMs);
  }
  return { limits, released };
}

test("HEY-508: a copy with fewer cores than the unbroken run had gets as much longer, and one with more keeps its limit", async () => {
  const { limits, released } = await limitsWith([400, 100, 800, 400]);
  assert.deepEqual(limits, [12_000, 3000, 3000]);
  assert.deepEqual(released, [400, 100, 800, 400]);
});
