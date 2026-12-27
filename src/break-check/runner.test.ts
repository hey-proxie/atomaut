/** HEY-489: a fault is written only into the text it was placed in */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { written } from "./break-check.e2e.test.support.ts";
import { runnerOf } from "./runner.ts";
import { sourceHashOf } from "./source-hash.ts";

test("HEY-489: a file that changed since the fault was placed is not broken, and no test runs", async () => {
  const directory = temporaryDirectory("runner-");
  mkdirSync(join(directory, "job-0"));
  written(directory, { "copy-0/a.py": "added\none = 1\n" });
  const selection = { command: ["never"], bailArguments: [], reportName: "", files: {} };
  const run = runnerOf({ directory, copies: [join(directory, "copy-0")], selection, isolations: [[]], folder: "", extra: {}, memoryBytes: 1, scopeName: null, control: { systemctl: async () => "" }, signal: new AbortController().signal });
  const fault = { file: "a.py", line: 1, words: "w", start: 0, end: 3, text: "two", sourceHash: sourceHashOf("one = 1\n") };
  const end = await run({ job: 0, files: [], fault, timeLimitMs: null, bail: false });
  assert.equal(end.stopped, "changed");
  assert.equal(readFileSync(join(directory, "copy-0/a.py"), "utf8"), "added\none = 1\n");
});
