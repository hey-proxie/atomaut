// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- reads .github/workflows/ci.yml; no network, no `gh`
/** HEY-441: the `slow-core` job runs on every event, is limited to 5 minutes, installs nothing for a change that affects no file, and blocks the merge through `gate`. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

const CI_YML = fileURLToPath(new URL("../../../.github/workflows/ci.yml", import.meta.url));
const ci = parse(readFileSync(CI_YML, "utf8"));
const job = ci.jobs["slow-core"];
const stepRunning = (text: string): any => job.steps.find((step: any) => step.run?.includes(text));
const installOf = (steps: any[]): string[] => steps.flatMap((step) => step.run?.split("\n") ?? []).map((text: string) => text.trim()).filter((text: string) => text.startsWith("npm install --no-save"));

test("the job has no `if:`, so it is never skipped, and is limited to 5 minutes beside the other jobs", () => {
  assert.equal(job.if, undefined);
  assert.equal(job.needs, undefined);
  assert.equal(job["timeout-minutes"], 5);
});

test("gate needs the job and reads its result", () => {
  assert.ok(ci.jobs.gate.needs.includes("slow-core"));
  assert.ok(ci.jobs.gate.steps.at(-1).run.includes("needs.slow-core.result"));
});

test("files are chosen before anything is installed, and nothing is installed or run for a change that affects none", () => {
  const chosenAt = job.steps.findIndex((step: any) => step.id === "chosen");
  assert.match(job.steps[chosenAt].run, /slow-core\.ts --base HEAD\^1 --choose-only/);
  const later = job.steps.slice(chosenAt + 1);
  assert.ok(later.length > 0);
  for (const step of later) assert.equal(step.if, "steps.chosen.outputs.files", step.name);
  assert.equal(stepRunning("--files").env.FILES, "${{ steps.chosen.outputs.files }}");
});

test("the job installs what `suite` installs", () => {
  assert.deepEqual(installOf(job.steps), installOf(ci.jobs.suite.steps));
});

test("a draft pull request, a merge queue and a push check nothing out and choose nothing", () => {
  assert.equal(job.steps[0].if, "github.event_name != 'pull_request' || github.event.pull_request.draft");
  const onReady = job.steps.filter((step: any) => step.if === "github.event_name == 'pull_request' && !github.event.pull_request.draft");
  assert.deepEqual(onReady.map((step: any) => step.id ?? step.uses), ["checkout", "actions/setup-node@v7", "chosen"]);
});
