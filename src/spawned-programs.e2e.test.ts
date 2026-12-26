/**
 * THE TWO PROGRAMS ROW MODE SPAWNS, AS THE CHILD PROCESS SEES THEM (HEY-80 named them by their command). Each real call starts a real `node`, and a preload the child inherits writes back the
 * program and the flags it was started with, then exits before the program runs. So the assertion is on what was spawned, however the caller names it.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { readHostDrift } from "./work-gate/tick/tick-decisions-and-flags.ts";
import { checkChairmanPath } from "./wake/release-line-and-seats.ts";

const SRC = fileURLToPath(new URL(".", import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), "spawned-programs-"));
const inherited = process.env.NODE_OPTIONS;

before(() => {
  const preload = join(scratch, "report-argv.mjs");
  writeFileSync(preload, String.raw`const started = process.argv.slice(1).join(" ");
process.stdout.write(JSON.stringify({ asked: true, findings: [{ unit: started, problem: "p", detail: "d" }], lines: [started], report: null }) + "\n");
process.exit(0);
`);
  process.env.NODE_OPTIONS = `--import ${pathToFileURL(preload).href}`;
});

after(() => {
  if (inherited === undefined) delete process.env.NODE_OPTIONS;
  else process.env.NODE_OPTIONS = inherited;
  rmSync(scratch, { recursive: true, force: true });
});

test("the gate's host read spawns `host-units.ts --json`", () => {
  assert.deepEqual(readHostDrift()?.map((finding) => finding.unit), [`${SRC}commands/host-units-cli.ts --json`]);
});

test("the tick's chairman-path step spawns `messaging/selftest.ts --tick`", () => {
  const lines = checkChairmanPath({ ask: () => ({ spawn: true, line: null }), queueFile: join(scratch, "queue"), now: 0 });
  assert.deepEqual(lines, [`${SRC}commands/messaging/selftest/selftest-cli.ts --tick`]);
});
