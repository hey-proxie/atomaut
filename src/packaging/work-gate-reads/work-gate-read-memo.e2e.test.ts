// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- `gh` is never reached: the two cases here start the gate's own process over a stub `gh` first on PATH that only counts.
/** agent-org#1095: the gate's own process holds the read memo from import, which only a process started as the gate can show (`work-gate-read-memo.test.ts` holds the rest). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { ImportedRun } from "./work-gate-read-memo.types.ts";

/**
 * Imports the reads in a fresh process whose `argv[1]` is `entry`, asks the same read twice, and reports what the stub `gh` was asked and what the process said.
 * Importing `reads.ts` is what holds the memo in that process.
 * @param entry the script path the process is made to believe it was started as
 */
function importedAs(entry: string): ImportedRun {
  const code = `const [entry, readsPath, exitPath] = process.argv.slice(1);
    process.argv[1] = entry;
    await import("file://" + readsPath);
    const reads = await import("file://" + exitPath);
    reads.defaultRun(["pr", "list", "--state", "merged", "--limit", "100"]);
    reads.defaultRun(["pr", "list", "--state", "merged", "--limit", "100"]);`;
  const reads = fileURLToPath(new URL("../../work-gate/reads.ts", import.meta.url));
  const exit = fileURLToPath(new URL("../../work-gate/reads/read-memo-and-exit.ts", import.meta.url));
  const gh = countingGh();
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", code, entry, reads, exit], { encoding: "utf8", env: gh.env });
  assert.equal(result.status, 0, result.stderr);
  return { asked: gh.calls().length, said: result.stderr };
}

/** A `gh` that logs each call, in a directory of its own: the environment that puts it first on PATH, and what it was asked. */
function countingGh() {
  const directory = temporaryDirectory("read-memo-");
  const log = join(directory, "calls.log");
  writeFileSync(log, "");
  writeFileSync(join(directory, "gh"), `#!/bin/sh\necho "$*" >> '${log}'\necho answer\n`);
  chmodSync(join(directory, "gh"), 0o755);
  const environment: NodeJS.ProcessEnv = { ...process.env, PATH: `${directory}:${process.env.PATH}` };
  delete environment.GH_REPO;
  return { env: environment, calls: () => readFileSync(log, "utf8").split("\n").filter((line) => line !== "") };
}

test("the gate's process holds the memo from import and says what it answered as it ends", () => {
  const { asked, said } = importedAs(fileURLToPath(new URL("../../work-gate.ts", import.meta.url)));
  assert.equal(asked, 1);
  assert.match(said, /read memo: 1 identical read\(s\) answered from memory, 1 distinct answer\(s\) held/);
});

test("CONTROL: a process that imports the reads and is not the gate makes both calls and says nothing", () => {
  const { asked, said } = importedAs(fileURLToPath(new URL("../../row-claim.ts", import.meta.url)));
  assert.equal(asked, 2);
  assert.doesNotMatch(said, /read memo/);
});

