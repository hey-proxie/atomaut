// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- reads .github/workflows/ci.yml; no network, no `gh`
/** HEY-356: the `test-titles` job compares every pull request with the live body, and `gate` needs it and reads its result. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { parse } from "yaml";

interface Step { uses?: string; run?: string; if?: string; with?: Record<string, unknown> }
interface Job { if?: string; needs?: string[] | string; steps?: Step[] }
interface Workflow { jobs: Record<string, Job> }

const load = (): Workflow => parse(readFileSync(new URL("../../.github/workflows/ci.yml", import.meta.url), "utf8")) as Workflow;
const scriptOf = (job: Job | undefined): string => (job?.steps ?? []).map((step) => step.run ?? "").join("\n");
const cliModules = readdirSync(new URL("./", import.meta.url)).filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"));

/** Each check of the `test-titles` job and `gate`: what is wrong in `ci`, or `null`. */
const CHECKS: ReadonlyArray<(ci: Workflow) => string | null> = [
  (ci) => (ci.jobs["test-titles"] === undefined ? "there is no `test-titles` job" : null),
  (ci) => (ci.jobs["test-titles"]?.if === undefined ? null : "the job has an `if:`, so a skipped run would be read by gate"),
  (ci) => (ci.jobs["test-titles"]?.steps?.find((step) => step.uses?.startsWith("actions/checkout"))?.with?.["fetch-depth"] === 0 ? null : "the checkout is shallow, so there may be no merge base"),
  (ci) => (/test-titles-cli\.ts" --base HEAD\^1 --head HEAD\^2\b/.test(scriptOf(ci.jobs["test-titles"])) ? null : "the CLI is not run from HEAD^1 to HEAD^2"),
  (ci) => (/PR_BODY="\$\(gh api "repos\/\$REPOSITORY\/pulls\/\$NUMBER" --jq [^\n]*\n\s*export PR_BODY/.test(scriptOf(ci.jobs["test-titles"])) ? null : "the body is not read live, on a line of its own"),
  (ci) => (scriptOf(ci.jobs["test-titles"]).includes("typescript@^6.0.3") ? null : "typescript is not installed for the CLI"),
  (ci) => ([...cliModules.map((name) => `src/test-titles/${name}`), "src/lib/git-env.ts"].every((path) => scriptOf(ci.jobs["test-titles"]).includes(path)) ? null : "a module the CLI imports is not copied beside it"),
  (ci) => (Array.isArray(ci.jobs.gate?.needs) && ci.jobs.gate.needs.includes("test-titles") ? null : "gate does not need the `test-titles` job"),
  (ci) => (scriptOf(ci.jobs.gate).includes("${{ needs.test-titles.result }}") ? null : "gate's script does not read the test-titles job's result"),
];

const problems = (ci: Workflow): string[] => CHECKS.map((check) => check(ci)).filter((problem): problem is string => problem !== null);

/** `ci` with the job `name` replaced by `edit` of it, or removed when `edit` gives none. */
function editJob(ci: Workflow, name: string, edit: (job: Job) => Job | undefined): Workflow {
  const jobs = Object.entries(ci.jobs).flatMap(([each, job]) => (each !== name ? [[each, job]] : edit(job) === undefined ? [] : [[each, edit(job)]]));
  return { ...ci, jobs: Object.fromEntries(jobs) as Workflow["jobs"] };
}

/** `job` with `edit` applied to each step's `run` text. */
const editRuns = (job: Job, edit: (run: string) => string): Job => ({ ...job, steps: job.steps?.map((step) => (step.run === undefined ? step : { ...step, run: edit(step.run) })) });

test("HEY-356: the real ci.yml passes every test-titles check", () => {
  assert.deepEqual(problems(load()), []);
});

test("HEY-356: each test-titles check sees the thing it checks broken, on a copy", () => {
  const ci = load();
  const seen = (name: string, edit: (job: Job) => Job | undefined): string => problems(editJob(ci, name, edit)).join("\n");
  const runs = (name: string, from: string, to: string): string => seen(name, (job) => editRuns(job, (run) => run.replace(from, to)));
  assert.match(seen("test-titles", () => undefined), /no `test-titles` job/);
  assert.match(seen("test-titles", (job) => ({ ...job, if: "github.event_name == 'pull_request'" })), /has an `if:`/);
  assert.match(seen("test-titles", (job) => ({ ...job, steps: job.steps?.map((step) => (step.uses?.startsWith("actions/checkout") ? { ...step, with: { "fetch-depth": 2 } } : step)) })), /shallow/);
  assert.match(runs("test-titles", "--head HEAD^2", "--head HEAD"), /HEAD\^1 to HEAD\^2/);
  assert.match(runs("test-titles", "export PR_BODY", ":"), /not read live/);
  assert.match(runs("test-titles", "typescript@^6.0.3", "yaml"), /typescript is not installed/);
  assert.match(runs("test-titles", "src/test-titles/read-titles.ts", ""), /not copied/);
  assert.match(seen("gate", (job) => ({ ...job, needs: (job.needs as string[]).filter((need) => need !== "test-titles") })), /gate does not need/);
  assert.match(runs("gate", "${{ needs.test-titles.result }}", "success"), /does not read/);
});
