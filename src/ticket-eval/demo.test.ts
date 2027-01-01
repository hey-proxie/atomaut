import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { compareCodeUnits } from "../lib/code-unit-order.ts";
import { evalCommand } from "./command.ts";

const folders: string[] = [];
after(() => {
  for (const folder of folders) rmSync(folder, { recursive: true, force: true });
});

function temporaryFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), "ticket-eval-"));
  folders.push(folder);
  return folder;
}

/** What `atomaut eval` prints and answers for the arguments in `argv`. */
function run(argv: readonly string[]) {
  let printed = "";
  const code = evalCommand(argv, (text) => { printed += text; });
  return { code, printed };
}

const sectionOf = (printed: string, name: string) => printed.split("[simulated] === ").find((section) => section.startsWith(`${name}:`)) as string;

test("the demo shows an improvement, a regression, a tie, a timeout and a missing revision, every line marked simulated", { timeout: 60_000 }, () => {
  const { code, printed } = run(["demo"]);
  assert.equal(code, 0);
  assert.deepEqual(printed.trimEnd().split("\n").filter((line) => !line.startsWith("[simulated] ")), []);
  assert.match(sectionOf(printed, "improvement"), /Verdict: \*\*better\*\*/);
  assert.match(sectionOf(printed, "regression"), /Verdict: \*\*worse\*\*/);
  assert.match(sectionOf(printed, "tie"), /Verdict: \*\*no useful difference\*\*/);
  assert.match(sectionOf(printed, "timeout"), /Verdict: \*\*insufficient evidence\*\*/);
  assert.match(sectionOf(printed, "timeout"), /case-01, candidate, trial 1: timeout \(no answer in 30 minutes\)/);
  assert.deepEqual(sectionOf(printed, "timeout").match(/case-\d+, candidate, trial 1: timeout/g)?.map((line) => line.split(",", 1)[0]), ["case-01", "case-02", "case-03"]);
  assert.match(sectionOf(printed, "missing-revision"), /no-such-branch \(no such revision\)/);
  assert.match(sectionOf(printed, "missing-revision"), /case-01, case-02, .*case-40: candidate has 0 of 3 trials \(missing-revision/);
});

test("compare reads what the demo kept and writes the same report in Markdown and JSON", () => {
  const folder = temporaryFolder();
  run(["demo", "--out", folder]);
  assert.deepEqual(readdirSync(folder).toSorted(compareCodeUnits), ["improvement", "missing-revision", "regression", "tie", "timeout"]);
  const kept = join(folder, "improvement");
  const out = join(folder, "again", "nested");
  const { code, printed } = run(["compare", "--results", join(kept, "results.json"), "--plan", join(kept, "plan.json"), "--out", out]);
  assert.equal(code, 0);
  assert.equal(readFileSync(join(out, "report.md"), "utf8"), printed);
  assert.equal(readFileSync(join(kept, "report.md"), "utf8"), printed);
  assert.match(printed, /\| simulated \| case-21 \| 0\.0% → 100\.0% \(\+100\.0%\) \|/);
  const report = JSON.parse(readFileSync(join(out, "report.json"), "utf8"));
  assert.deepEqual([report.mode, report.verdict, report.pairs.length, report.totals.quality.delta.toFixed(3)], ["simulated", "better", 40, "0.200"]);
});

test("compare exits 2 on results made under another plan, and refuses what it cannot read", () => {
  const folder = temporaryFolder();
  run(["demo", "--out", folder]);
  const results = join(folder, "tie", "results.json");
  const plan = join(folder, "tie", "plan.json");
  const other = join(folder, "other.json");
  const planned = JSON.parse(readFileSync(plan, "utf8"));
  writeFileSync(other, JSON.stringify({ ...planned, minimumCases: 5 }));
  const { code, printed } = run(["compare", "--results", results, "--plan", other]);
  assert.equal(code, 2);
  assert.match(printed, /Verdict: \*\*invalid\*\*/);
  assert.doesNotMatch(printed, /Paired totals/);
  const stops = (argv: string[], why: RegExp) => assert.throws(() => run(argv), { name: "CommandStopError", exitCode: 2, message: why });
  stops(["compare", "--results", results], /compare needs --results and --plan/);
  stops(["compare", "--plan", plan], /compare needs --results and --plan/);
  stops(["compare", "--results", join(folder, "none.json"), "--plan", plan], /REFUSED: ENOENT/);
  assert.throws(() => run(["compare", "--results", join(folder, "none.json"), "--plan", plan]), (error: Error) => (error.cause as NodeJS.ErrnoException).code === "ENOENT");
  stops(["demo", "--live"], /REFUSED: Unknown option '--live'/);
  stops(["run"], /usage: atomaut eval compare/);
});
