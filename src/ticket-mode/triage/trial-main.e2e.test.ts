/**
 * HEY-675: the trial command names what it misses, and words the comparison again from a run with no model asked
 */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";

const COMMAND = fileURLToPath(new URL("trial-main.ts", import.meta.url));
const trial = (given: readonly string[]) => promisify(execFile)(process.execPath, [COMMAND, ...given]);

test("HEY-675: the trial refuses to start without an option it needs", async () => {
  await assert.rejects(trial(["--notes=/nowhere"]), /missing: --goal, --clones, --at, --max-usd, --out/);
});

test("HEY-675: with --again the comparison is worded from run.json", async () => {
  const folder = temporaryDirectory("triage-again-");
  const write = (name: string, value: unknown) => writeFileSync(join(folder, name), JSON.stringify(value));
  write("batch-a.json", [{ id: "plain", members: [{ title: "first", description: "d" }] }]);
  write("run.json", { verdicts: [], closing: [], unjudged: ["plain"], failures: [], groups: [], refused: [], usd: 2, readerTokens: 0 });
  await trial([`--notes=${folder}`, "--goal=g", "--clones=c", "--at=t", "--max-usd=1", `--out=${folder}`, "--again"]);
  assert.match(readFileSync(join(folder, "comparison.md"), "utf8"), /Cost: \$2\.00[\s\S]*\| plain \| first \|/);
});
