// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- nothing here calls `gh`; the project's script is a fixture that writes a file
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { parse } from "yaml";
import { temporaryDirectory } from "../lib/tmp-fixture.ts";
import { oneFolder } from "../project/project-config.ts";
import { OUTSIDE_REPORTS_SWITCH, outsideReport } from "./outside-reports.ts";
import { liveDependencies as liveDeps } from "./outside-reports.ts";

const declaration = (reports: unknown): string => JSON.stringify({ units: { reports } });

/**
 * A project checkout whose report script keeps the real reports' contract: one post per period, the second finds it and says so.
 * The fixture stands for the project's script, and only the project's own test proves that script keeps the contract.
 */
function fixtureProject() {
  const dir = temporaryDirectory("outside-reports-");
  mkdirSync(join(dir, "scripts"));
  writeFileSync(join(dir, "scripts/report.mjs"), [
    'import { appendFileSync, existsSync, readFileSync } from "node:fs";',
    'const week = process.argv.find((a) => a.startsWith("--week="))?.slice(7) ?? "2026-10-05";',
    'const posted = existsSync("posted.txt") ? readFileSync("posted.txt", "utf8") : "";',
    'if (posted.split("\\n").includes(week)) { console.log(`already posted for ${week}: posting nothing`); process.exit(0); }',
    'appendFileSync("posted.txt", week + "\\n"); console.log(`posted for ${week}`);',
  ].join("\n"));
  return { dir };
}

type Step = { uses?: string; run?: string; env?: Record<string, string>; with?: Record<string, unknown> };
const workflow = parse(readFileSync(new URL("../../.github/workflows/org-reports.yml", import.meta.url), "utf8"));
const steps: Step[] = workflow.jobs.report.steps;

test("8. THE LIVE READ: the flag comes from the project's own .agent-org/decisions.json, and the declaration and script from the same checkout -- true runs, false and absent do nothing", () => {
  const project = (decisions: string | null) => {
    const { dir } = fixtureProject();
    mkdirSync(join(dir, ".agent-org"));
    writeFileSync(join(dir, ".agent-org/project.json"), declaration({ "ci-health": { script: "scripts/report.mjs", args: [] } }));
    if (decisions !== null) writeFileSync(join(dir, ".agent-org/decisions.json"), decisions);
    return dir;
  };
  const posts = (dir: string) => (existsSync(join(dir, "posted.txt")) ? readFileSync(join(dir, "posted.txt"), "utf8").split("\n").filter(Boolean) : []);
  const quietly = { say: () => {} };
  const on = project(JSON.stringify({ [OUTSIDE_REPORTS_SWITCH]: true }));
  const result = outsideReport("ci-health", [], { ...liveDeps(quietly.say, oneFolder(on)), say: quietly.say });
  assert.equal(result.ran && result.code, 0, "the flag is read from the checkout's decisions.json, so the script runs");
  assert.deepEqual(posts(on), ["2026-10-05"]);
  const assertNotRunWhen = (what: string, decisions: string | null) => {
    const off = project(decisions);
    const refused = outsideReport("ci-health", [], liveDeps(quietly.say, oneFolder(off)));
    assert.deepEqual(refused, { ran: false, why: "off" }, what);
    assert.deepEqual(posts(off), [], `${what}: the script did not run`);
  };
  for (const [what, decisions] of [["false", JSON.stringify({ [OUTSIDE_REPORTS_SWITCH]: false })], ["absent key", JSON.stringify({ "routing.haikuDefault": true })], ["no file", null], ["unreadable", "not json"]] as const) {
    assertNotRunWhen(what, decisions);
  }
});

test("8b. HEY-2: SETTINGS KEPT APART FROM THE CHECKOUT -- the switch and the declaration are read from the settings folder, and the declared script, a file of the repository, runs in the checkout", () => {
  const { dir: checkout } = fixtureProject();
  const settings = temporaryDirectory("outside-reports-settings-");
  mkdirSync(join(settings, ".agent-org"));
  writeFileSync(join(settings, ".agent-org/project.json"), declaration({ "ci-health": { script: "scripts/report.mjs", args: [] } }));
  writeFileSync(join(settings, ".agent-org/decisions.json"), JSON.stringify({ [OUTSIDE_REPORTS_SWITCH]: true }));
  const result = outsideReport("ci-health", [], liveDeps(() => {}, { checkout, settings }));
  assert.equal(result.ran && result.code, 0, "the switch is on in the settings folder and the script is found in the checkout");
  assert.deepEqual(readFileSync(join(checkout, "posted.txt"), "utf8").split("\n").filter(Boolean), ["2026-10-05"], "the script ran with the checkout as its working directory");
  assert.equal(existsSync(join(settings, "posted.txt")), false, "nothing ran in the settings folder");
});

test("11. the report step picks the report from the trigger: the daily cron is the verdict, any other schedule is CI health, and a dispatch names its own", () => {
  const dir = temporaryDirectory("org-reports-step-");
  mkdirSync(join(dir, "bin"));
  mkdirSync(join(dir, "project"));
  writeFileSync(join(dir, "bin/node"), '#!/bin/sh\necho "node $*"\n');
  chmodSync(join(dir, "bin/node"), 0o755);
  const run = steps[steps.length - 1].run ?? "";
  const crons: string[] = workflow.on.schedule.map((entry: { cron: string }) => entry.cron);
  const daily = crons.filter((cron) => /^\d+ \d+ \* \* \*$/.test(cron));
  assert.equal(daily.length, 1, "exactly one daily cron, and it is the verdict's");
  const chosen = (schedule: string, dispatched: string) =>
    spawnSync("bash", ["-e", "-c", run], { cwd: join(dir, "project"), encoding: "utf8", env: { PATH: `${join(dir, "bin")}:${process.env.PATH}`, SCHEDULE: schedule, DISPATCHED: dispatched } }).stdout.trim();
  assert.equal(chosen(daily[0], ""), 'node ../tool/src/bin.ts outside-reports outsider-verdict');
  for (const cron of crons.filter((cron) => cron !== daily[0])) assert.equal(chosen(cron, ""), "node ../tool/src/bin.ts outside-reports ci-health", cron);
  assert.equal(chosen("", "ci-health"), "node ../tool/src/bin.ts outside-reports ci-health", "a dispatch of ci-health");
  assert.equal(chosen("", "outsider-verdict"), "node ../tool/src/bin.ts outside-reports outsider-verdict", "a dispatch of the verdict");
  assert.equal(chosen(daily[0], "ci-health"), "node ../tool/src/bin.ts outside-reports ci-health", "a dispatch wins over the schedule it was run beside");
});
