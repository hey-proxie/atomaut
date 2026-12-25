// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: GRACE_HOURS -- every read in this file is the fake code host's (A11-160, step 9); the live reads are run by hand and pasted on the pull request a11ign/a11ign#3659: did ci-health.yml's Monday comment arrive? Pure cases over the fake code host's workflows and comments, no network, and one read-only look at the project's own script, and one run of its reading pipeline over fixture reads.
/**
 * The readers #4080 adds are imported by namespace, so a run without them fails each test and not the file's import.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, test } from "node:test";
import {
  GRACE_HOURS, VERDICT, ciHealthLiveness, ciHealthOrders, declarationFrom, headingForRun, latestSlot, readCiHealth, readingLine, slotFromWorkflow,
} from "./ci-health-liveness.ts";
import * as everyTracker from "./ci-health-liveness.ts";
import type { PipelineReport } from "./ci-health-liveness.types.ts";
import { homeHostConfig } from "../host/host-config.ts";
import { forgetActivation, substituteCodeHost } from "../plugins/active.ts";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";
import { fakeRow, type FakeRowsWorld } from "../plugins/fakes/code-host-rows.ts";
import { PROJECT_TREE_ENV } from "../test-host/test-host-project-tree.ts";
import { parseReadingText } from "../ticket-mode/readings/reading.ts";

const MONDAY_SLOT = { minute: 43, hour: 6, weekday: 1 };
const SLOT_AT = "2026-10-05T06:43:00.000Z";
const GRACE_ENDS = "2026-10-05T12:43:00.000Z";
const HEADING = "## CI health, week of 2026-09-28";
const SCHEDULE_RUN = { id: 37_200_000_001, event: "schedule", created_at: "2026-10-05T07:10:12Z", conclusion: "success" };
const DISPATCH_RUN = { id: 37_124_395_988, event: "workflow_dispatch", created_at: "2026-10-03T12:54:25Z", conclusion: "success" };
const COMMENT = `${HEADING}\n\nWindow: runs of \`ci.yml\` created from 2026-09-28T00:00:00Z to 2026-10-05T00:00:00Z`;
const AFTER_GRACE = new Date("2026-10-05T14:00:00Z");
const WORKFLOW_PATH = ".github/workflows/ci-health.yml";
const CRON_TEXT = 'on:\n  schedule:\n    - cron: "43 6 * * 1"\n  workflow_dispatch:\n';
const RATE_LIMIT = new Error("HTTP 403: API rate limit exceeded");

afterEach(() => forgetActivation());

const read = (over: Partial<Parameters<typeof ciHealthLiveness>[0]>) => ciHealthLiveness({ now: AFTER_GRACE, slot: MONDAY_SLOT, runs: [], comments: [], workflowState: "active", ...over });

test("the grace is six hours, the row's floor from #965's five-hour lateness", () => {
  assert.equal(GRACE_HOURS, 6);
  assert.equal(read({}).graceEndsAt, GRACE_ENDS);
});

test("PRESENT: the week's schedule run and its comment both exist", () => {
  const reading = read({ runs: [DISPATCH_RUN, SCHEDULE_RUN], comments: [COMMENT] });
  assert.equal(reading.verdict, VERDICT.PRESENT);
  assert.equal(reading.runId, SCHEDULE_RUN.id);
  assert.equal(reading.heading, HEADING);
});

test("NOT YET: one minute before the grace ends, with nothing there yet", () => {
  const reading = read({ now: new Date("2026-10-05T12:42:00Z") });
  assert.equal(reading.verdict, VERDICT.NOT_YET);
  assert.equal(reading.slotAt, SLOT_AT);
});

test("the grace's own minute is SILENT: NOT YET ends AT the grace, not a minute after", () => {
  assert.equal(read({ now: new Date(GRACE_ENDS) }).verdict, VERDICT.SILENT);
});

test("NOT YET also covers a run whose comment is still on its way, and PRESENT does not wait for the grace", () => {
  const early = new Date("2026-10-05T07:30:00Z");
  assert.equal(read({ now: early, runs: [SCHEDULE_RUN] }).verdict, VERDICT.NOT_YET);
  assert.equal(read({ now: early, runs: [SCHEDULE_RUN], comments: [COMMENT] }).verdict, VERDICT.PRESENT);
});

test("SILENT: grace passed, no schedule run, and the workflow's state is printed beside it", () => {
  const reading = read({ runs: [DISPATCH_RUN], workflowState: "disabled_inactivity" });
  assert.equal(reading.verdict, VERDICT.SILENT);
  assert.notEqual(reading.verdict, VERDICT.PRESENT);
  assert.match(reading.detail, /workflow state: disabled_inactivity/);
});

test("SILENT, never PRESENT: a comment with the right heading but no schedule run behind it (a dispatch posted it)", () => {
  const reading = read({ runs: [DISPATCH_RUN], comments: [COMMENT] });
  assert.equal(reading.verdict, VERDICT.SILENT);
  assert.match(reading.detail, /a CI-health comment exists, but no `schedule` run produced one/);
});

test("a dispatch run INSIDE the slot's week is not a schedule run: the Monday comment must come from the schedule", () => {
  const dispatchedMonday = { ...DISPATCH_RUN, id: 2, created_at: "2026-10-05T08:00:00Z" };
  assert.equal(read({ runs: [dispatchedMonday], comments: [COMMENT] }).verdict, VERDICT.SILENT);
});

test("a schedule run of an EARLIER week is not this slot's run", () => {
  const lastWeek = { ...SCHEDULE_RUN, id: 1, created_at: "2026-09-28T07:00:00Z" };
  assert.equal(read({ runs: [lastWeek], comments: ["## CI health, week of 2026-09-21"] }).verdict, VERDICT.SILENT);
});

test("NO COMMENT: a schedule run and no comment (the positive control: a function returning PRESENT here is RED)", () => {
  const reading = read({ runs: [SCHEDULE_RUN], comments: [] });
  assert.equal(reading.verdict, VERDICT.NO_COMMENT);
  assert.notEqual(reading.verdict, VERDICT.PRESENT);
  assert.match(reading.detail, /37200000001/);
});

test("NO COMMENT, not PRESENT: another week's heading is not this week's comment", () => {
  const dispatchWeek = "## CI health, week of 2026-09-26\n\n...";
  assert.equal(read({ runs: [SCHEDULE_RUN], comments: [dispatchWeek] }).verdict, VERDICT.NO_COMMENT);
});

test("a run GitHub delayed past midnight is looked for under the heading its own day would write", () => {
  const lateRun = { ...SCHEDULE_RUN, created_at: "2026-10-06T01:00:00Z" };
  assert.equal(headingForRun(lateRun.created_at), "## CI health, week of 2026-09-29");
  const now = new Date("2026-10-06T03:00:00Z");
  assert.equal(read({ now, runs: [lateRun], comments: ["## CI health, week of 2026-09-29"] }).verdict, VERDICT.PRESENT);
  assert.equal(read({ now, runs: [lateRun], comments: [COMMENT] }).verdict, VERDICT.NO_COMMENT);
});

function assertInconclusive(name: string, over: object) {
  const reading = read({ runs: [SCHEDULE_RUN], comments: [COMMENT], ...over });
  assert.equal(reading.verdict, VERDICT.CANNOT_TELL, name);
  assert.match(reading.detail, /INCONCLUSIVE, not healthy/, name);
}

test("CANNOT TELL: a null list, whichever one, is never read as healthy", () => {
  for (const [name, over] of [["runs", { runs: null }], ["comments", { comments: null }], ["slot", { slot: null }]] as [string, object][]) assertInconclusive(name, over);
  assert.equal(read({ runs: null, comments: null }).verdict, VERDICT.CANNOT_TELL);
});

test("CANNOT TELL names the lookup that failed, and a null list inside the grace is still CANNOT TELL", () => {
  const reading = read({ now: new Date("2026-10-05T08:00:00Z"), runs: null, comments: [COMMENT] });
  assert.equal(reading.verdict, VERDICT.CANNOT_TELL);
  assert.match(reading.detail, /schedule` runs/);
});

test("a rate limit (every read is refused) reads CANNOT TELL, end to end through the reads", () => {
  const world = codeHost();
  refuseRepository(world, "a11ign/a11ign");
  const reading = readCiHealth({ declared: { repo: "a11ign/a11ign", workflow: "ci-health.yml", issue: 928 } }, AFTER_GRACE);
  assert.equal(reading.verdict, VERDICT.CANNOT_TELL);
  assert.match(reading.detail, /rate limit exceeded/);
  assert.deepEqual(ciHealthOrders(reading), []);
});

test("the reads ask the code host for the workflow, its schedule runs and the comments since the slot, and the verdict follows their answers", () => {
  const world = codeHost();
  seedTracker(world, "a11ign/a11ign", { runs: [SCHEDULE_RUN], comments: [[COMMENT, "2026-10-05T07:30:00Z"]] });
  const reading = readCiHealth({ declared: { repo: "a11ign/a11ign", workflow: "ci-health.yml", issue: 928 } }, AFTER_GRACE);
  assert.equal(reading.verdict, VERDICT.PRESENT);
  assert.deepEqual(world.calls, ["workflowDefinitionOf a11ign/a11ign ci-health.yml", `rawFileTextOf a11ign/a11ign ${WORKFLOW_PATH}`, "scheduledRunsOf a11ign/a11ign ci-health.yml", "reportCommentBodiesOf a11ign/a11ign#928"]);
});

test("the comments are asked for SINCE the slot: last week's report does not stand in for this week's", () => {
  const world = codeHost();
  seedTracker(world, "a11ign/a11ign", { runs: [SCHEDULE_RUN], comments: [[COMMENT, "2026-10-04T07:30:00Z"]] });
  const reading = readCiHealth({ declared: { repo: "a11ign/a11ign", workflow: "ci-health.yml", issue: 928 } }, AFTER_GRACE);
  assert.equal(reading.verdict, VERDICT.NO_COMMENT, "the one comment is older than the 06:43 slot, so the read does not return it");
});

test("a read the code host refuses is named in the reading, and the others are still made", () => {
  const world = codeHost();
  seedTracker(world, "a11ign/a11ign", { runs: [SCHEDULE_RUN], comments: [[COMMENT, "2026-10-05T07:30:00Z"]] });
  world.failures.set("scheduledRunsOf", new Error("HTTP 502: bad gateway"));
  const reading = readCiHealth({ declared: { repo: "a11ign/a11ign", workflow: "ci-health.yml", issue: 928 } }, AFTER_GRACE);
  assert.equal(reading.verdict, VERDICT.CANNOT_TELL);
  assert.match(reading.detail, /the workflow's `schedule` runs \(HTTP 502: bad gateway\)/);
  assert.ok(world.calls.includes("reportCommentBodiesOf a11ign/a11ign#928"), "the comments were read although the runs were refused");
});

test("the cron is read from the workflow file: exactly one plain `m h * * d`, else no slot", () => {
  assert.deepEqual(slotFromWorkflow('on:\n  schedule:\n    # note\n    - cron: "43 6 * * 1"\n'), MONDAY_SLOT);
  assert.deepEqual(slotFromWorkflow("  - cron: '0 7 * * 0'"), { minute: 0, hour: 7, weekday: 0 });
  assert.equal(slotFromWorkflow("  - cron: '0 7 * * 7'")!.weekday, 0);
  for (const text of ["on:\n  workflow_dispatch:\n", '- cron: "17 6 * * *"', '- cron: "*/5 * * * 1"', '- cron: "43 6 * * 1"\n- cron: "13 7 * * 1"', '- cron: "61 6 * * 1"', '- cron: "43 6 * * 8"']) {
    assert.equal(slotFromWorkflow(text), null, text);
  }
});

test("the latest slot is the Monday 06:43 at or before now", () => {
  assert.equal(latestSlot(new Date("2026-10-05T14:00:00Z"), MONDAY_SLOT).toISOString(), SLOT_AT);
  assert.equal(latestSlot(new Date(SLOT_AT), MONDAY_SLOT).toISOString(), SLOT_AT);
  assert.equal(latestSlot(new Date("2026-10-05T06:42:00Z"), MONDAY_SLOT).toISOString(), "2026-09-28T06:43:00.000Z");
  assert.equal(latestSlot(new Date("2026-10-04T23:00:00Z"), MONDAY_SLOT).toISOString(), "2026-09-28T06:43:00.000Z");
});

test("the gate's offer: SILENT and NO COMMENT each order product-manager once, keyed on slot and verdict", () => {
  const silent = ciHealthOrders(read({ runs: [DISPATCH_RUN] }));
  const noComment = ciHealthOrders(read({ runs: [SCHEDULE_RUN] }));
  assert.equal(silent.length, 1);
  assert.equal(noComment.length, 1);
  assert.equal(silent[0].session, "product-manager");
  assert.equal(silent[0].causeKey, `product-manager/ci-health-missing/${SLOT_AT}/silent`);
  assert.equal(noComment[0].causeKey, `product-manager/ci-health-missing/${SLOT_AT}/no-comment`);
  assert.deepEqual(ciHealthOrders(read({ runs: [DISPATCH_RUN] })), silent);
  assert.match(silent[0].prompt, /the `schedule` run is missing \(SILENT\)/);
  assert.match(noComment[0].prompt, /the comment on the report issue is missing \(NO COMMENT\)/);
});

test("no order for PRESENT, NOT YET or CANNOT TELL", () => {
  assert.deepEqual(ciHealthOrders(read({ runs: [SCHEDULE_RUN], comments: [COMMENT] })), []);
  const afterTheWeek = new Date("2026-10-05T12:42:00Z");
  assert.deepEqual(ciHealthOrders(read({ now: afterTheWeek })), []);
  assert.deepEqual(ciHealthOrders(read({ runs: null })), []);
});

test("the line the gate prints for a SILENT week", () => {
  const line = readingLine(read({ runs: [DISPATCH_RUN] }));
  assert.equal(line, "ci-health liveness: SILENT -- slot 2026-10-05T06:43:00.000Z: no `schedule` run of the 2026-10-05T06:43:00.000Z slot, 6 h grace over (workflow state: active)");
});

test("the declaration names the workflow and the issue beside each tracker's repo, and refuses what is absent or malformed", () => {
  const good = { tracker: [{ repo: "a11ign/a11ign" }], units: { ciHealthWorkflow: "ci-health.yml", ciHealthIssue: 928 } };
  assert.deepEqual(declarationFrom(JSON.stringify(good)), { declared: [{ key: "", repo: "a11ign/a11ign", workflow: "ci-health.yml", issue: 928 }] });
  const refused = [
    [{ ...good, tracker: [] }, /`repo` for every entry of `tracker`/],
    [{ ...good, tracker: [{ repo: "a11ign/a11ign" }, { key: "agent-org" }] }, /`repo` for every entry of `tracker`/],
    [{ ...good, units: { ciHealthIssue: 928 } }, /units\.ciHealthWorkflow/],
    [{ ...good, units: { ciHealthWorkflow: "ci-health.yml" } }, /units\.ciHealthIssue/],
    [{ ...good, units: { ciHealthWorkflow: "ci-health.yml", ciHealthIssue: "928" } }, /units\.ciHealthIssue/],
    [{ ...good, units: { ciHealthWorkflow: "ci-health.yml", ciHealthIssue: 0 } }, /units\.ciHealthIssue/],
  ];
  for (const [declaration, why] of refused) {
    const result = declarationFrom(JSON.stringify(declaration));
    assert.ok("refusal" in result && (why as any).test(result.refusal), JSON.stringify(declaration));
  }
  assert.ok("refusal" in declarationFrom("{not json"));
  assert.equal(readCiHealth({ refusal: "the project declaration (it does not declare units.ciHealthIssue)" }, AFTER_GRACE).verdict, VERDICT.CANNOT_TELL);
});

/**
 * The heading rule is derived from `scripts/ci-health.ts`, so a change to it there must not leave this module looking for a heading nobody writes. It is read as text, since importing it would need that project's node_modules.
 */
const SCRIPT = (() => {
  try {
    return primaryCheckoutScript();
  } catch {
    return null;
  }
})();

function primaryCheckoutScript() {
  const host = homeHostConfig();
  const checkout = host.projects.find((p) => p.id === host.primary)?.checkout;
  const path = checkout ? join(checkout, "scripts", "ci-health.ts") : null;
  return path !== null && existsSync(path) ? { path, text: readFileSync(path, "utf8") } : null;
}

const HOW_TO_RUN_THE_PIN = `run the pin with ${PROJECT_TREE_ENV}=<a checkout of the project> (docs/project-tree-dependency.md)`;

test("the heading, the seven-day window and the reading contract are still the script's", { skip: SCRIPT === null ? `the host names no primary checkout with scripts/ci-health.ts: ${HOW_TO_RUN_THE_PIN}` : false }, () => {
  assert.ok(SCRIPT);
  assert.match(SCRIPT.text, /commentHeading = \(\{ date \}(?:: \{[^}]*\})?\) => `## CI health, week of \$\{date\}`/);
  assert.match(SCRIPT.text, /const WINDOW_DAYS = 7;/);
  assert.match(SCRIPT.text, /export const READING_NAME = "ci-health";/);
  assert.match(SCRIPT.text, /const READING_SCHEMA = 1;/);
  assert.match(SCRIPT.text, /const date = window\.since\.slice\(0, "YYYY-MM-DD"\.length\);/);
});

/**
 * The runner serves the fixture project, which has no scripts/ci-health.ts, so the pin above skips unless a checkout is named on purpose. The variable is in the next test's name because rstest lists a skipped test by name and drops its reason.
 */
const PIN_NOT_ASKED_FOR = `${PROJECT_TREE_ENV} is unset, so the runner serves the fixture project, which has no scripts/ci-health.ts: ${HOW_TO_RUN_THE_PIN}`;
const PROJECT_TREE_PATH = process.env[PROJECT_TREE_ENV];
test(`the script pin RAN: the checkout ${PROJECT_TREE_ENV} names has the project's script`, { skip: PROJECT_TREE_PATH ? false : PIN_NOT_ASKED_FOR }, () => {
  assert.ok(SCRIPT, `${PROJECT_TREE_ENV} is set but the checkout it names has no scripts/ci-health.ts: the pin above skipped`);
});

const SCRIPT_IMPORTS = ["scripts/ci-health.ts", "scripts/agent-org-newest-tag.ts", "scripts/cli-flags.ts", "scripts/npm-cli-executable.ts", "packages/guards/src/git-env.ts"];

const HARNESS = `import { readRepository, renderReading, writeReading, READING_NAME } from "./scripts/ci-health.ts";

const targets = {
  workflow: "ci.yml",
  repositories: ["a11ign/app"],
  minimumPullRequests: 0,
  targets: {
    firstRunPassRate: { label: "First-run pass rate", unit: "ratio", atLeast: 0.8 },
    mergeQueueFailureRate: { label: "Merge-queue failure rate", unit: "ratio", atMost: 0.05 },
    ciRunsPerPullRequest: { label: "CI runs per pull request", unit: "ratio", atMost: 3 },
    callsPerMergedPullRequest: { label: "Calls per merged pull request", unit: "count", atMost: 50, readBy: "the calls-and-dollars reading" },
    dollarsPerMergedPullRequest: { label: "Dollars per merged pull request", unit: "dollars", atMost: 5, readBy: "the calls-and-dollars reading" },
  },
};

const runs = [
  { id: 1, event: "pull_request", conclusion: "success", head_sha: "11111111111111111111111111111111", head_branch: "feature/one", created_at: "2026-12-08T10:00:00Z", head_repository: { full_name: "a11ign/app" } },
  { id: 2, event: "pull_request", conclusion: "failure", head_sha: "22222222222222222222222222222222", head_branch: "feature/two", created_at: "2026-12-09T10:00:00Z", head_repository: { full_name: "a11ign/app" } },
];

const readings = [readRepository({ repository: "a11ign/app", runs, failedRuns: [], targets })];
const reading = renderReading({ date: "2026-12-07", window: { since: "2026-12-07T00:00:00Z", until: "2026-12-14T00:00:00Z" }, commit: "3333333333333333333333333333333333333333", readings });
writeReading(reading, process.argv[2]);
console.log(JSON.stringify({ name: READING_NAME, schema: reading.schema }));
`;

const PLANTED_FILES: [string, string][] = [
  ["package.json", "{ \"type\": \"module\" }\n"],
  ["node_modules/@a11ign/screenreader-fleet/package.json", "{ \"name\": \"@a11ign/screenreader-fleet\", \"exports\": { \"./cli-flags\": \"./cli-flags.mjs\" } }\n"],
  ["node_modules/@a11ign/screenreader-fleet/cli-flags.mjs", "export const refuseUnknownFlags = () => {};\n"],
  ["tool/package.json", "{ \"name\": \"atomaut\", \"type\": \"module\", \"exports\": { \"./leak-patterns\": \"./leak.mjs\" } }\n"],
  ["tool/leak.mjs", "export const assertNoLeakInArgv = () => {};\nexport const leakRefusalReason = () => null;\n"],
  ["harness.mjs", HARNESS],
];

function assertThePipelineWroteAReading(checkout: string): void {
  const directory = mkdtempSync(join(tmpdir(), "ci-health-reading-"));
  try {
    runAndAssert(directory, checkout);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function runAndAssert(directory: string, checkout: string): void {
  plantTheScript(directory, checkout);
  const reported = runThePipeline(directory);
  const text = readFileSync(join(directory, "reading.json"), "utf8");
  assertItIsTheReading(text, reported);
  assert.ok(!parseReadingText(text.replace('"schema": 1', '"schema": 2')).ok, "a reading of another schema is refused, so the parse above is not vacuous");
}

function plantTheScript(directory: string, checkout: string): void {
  for (const relative of SCRIPT_IMPORTS) {
    mkdirSync(dirname(join(directory, relative)), { recursive: true });
    copyFileSync(join(checkout, relative), join(directory, relative));
  }
  for (const [relative, text] of PLANTED_FILES) {
    mkdirSync(dirname(join(directory, relative)), { recursive: true });
    writeFileSync(join(directory, relative), text);
  }
}

function runThePipeline(directory: string): PipelineReport {
  const out = execFileSync(process.execPath, [join(directory, "harness.mjs"), join(directory, "reading.json")], { cwd: directory, env: { PATH: process.env.PATH, HOME: process.env.HOME, AGENT_ORG_TOOL: join(directory, "tool") }, encoding: "utf8", timeout: 60_000 });
  return JSON.parse(out.trim().split("\n").pop() ?? "{}");
}

function assertItIsTheReading(text: string, reported: PipelineReport): void {
  const parsed = parseReadingText(text);
  assert.ok(parsed.ok, parsed.ok ? "" : parsed.reason);
  assert.equal(parsed.reading.name, "ci-health");
  assert.equal(parsed.reading.name, reported.name);
  assert.equal(parsed.reading.schema, 1);
  assert.deepEqual(parsed.reading.misses.map((miss) => miss.id), ["a11ign/app firstRunPassRate"]);
}

const CHECKOUT = SCRIPT === null ? "" : dirname(dirname(SCRIPT.path));
const MISSING_IMPORTS = SCRIPT === null ? [] : SCRIPT_IMPORTS.filter((relative) => !existsSync(join(CHECKOUT, relative)));
const RUNTIME_SKIP = SCRIPT === null
  ? `the host names no primary checkout with scripts/ci-health.ts: ${HOW_TO_RUN_THE_PIN}`
  : (MISSING_IMPORTS.length > 0
    ? `the checkout ${CHECKOUT} lacks ${MISSING_IMPORTS.join(", ")}: the pipeline test below skips as the pin does (docs/project-tree-dependency.md)`
    : false);

test("the reading the script's pipeline writes is one this repo's reader accepts", { skip: RUNTIME_SKIP }, () => {
  assertThePipelineWroteAReading(CHECKOUT);
});

const TWO_TRACKERS = { tracker: [{ key: "", repo: "a11ign/a11ign" }, { key: "agent-org", repo: "a11ign/agent-org" }], units: { ciHealthWorkflow: "ci-health.yml", ciHealthIssue: 928 } };

/**
 * The fake code host with each tracker seeded as the answers say. A repository not listed has no workflow, as a tracker without one does.
 * @param answers each repository's state: `"present"`, `"silent"` (no run), or `"refused"` (every read is refused)
 */
function hostPerRepository(answers: Record<string, string>): FakeRowsWorld {
  const world = codeHost();
  for (const [repository, mode] of Object.entries(answers)) {
    if (mode === "refused") refuseRepository(world, repository);
    seedTracker(world, repository, mode === "present" ? { runs: [SCHEDULE_RUN], comments: [[COMMENT, "2026-10-05T07:30:00Z"]] } : {});
  }
  return world;
}

/**
 * Every read of the repository is refused with a rate limit, as a repository the account has no budget left for.
 * @param world the fake code host
 * @param repository the repository whose reads are refused
 */
function refuseRepository(world: FakeRowsWorld, repository: string): void {
  for (const operation of ["workflowDefinitionOf", "rawFileTextOf", "scheduledRunsOf", "reportCommentBodiesOf"]) world.failures.set(`${operation} ${repository}`, RATE_LIMIT);
}

/**
 * Seeds the repository as a tracker with the CI-health workflow, its file, the runs a schedule started and the report issue's comments. The comments are posted at the given times (ISO); the report issue is row 928.
 * A repository a test does not seed has no workflow, as a tracker without one does (HTTP 404).
 * @param world the fake code host
 * @param repository the tracker's repository
 * @param seed what the tracker holds, all optional
 * @param seed.runs the workflow's scheduled runs
 * @param seed.comments the report issue's comments, each as its body and creation time
 * @param seed.workflow the workflow's file name, ci-health.yml by default
 */
function seedTracker(world: FakeRowsWorld, repository: string, { runs = [] as object[], comments = [] as [string, string][], workflow = "ci-health.yml" } = {}): void {
  world.tail.readouts.workflows.set(`${repository}/${workflow}`, { path: WORKFLOW_PATH, state: "active", scheduledRuns: runs as never });
  world.tail.readouts.files.set(`${repository}:${WORKFLOW_PATH}`, CRON_TEXT);
  world.foreignRows.set(`${repository}#928`, fakeRow(world, 928, { comments: comments.map(([body, createdAt], id) => ({ id, body, createdAt })) }));
}

/** The fake code host the reads ask: nothing is held, so every read is a refusal until a test seeds a repository. */
function codeHost(): FakeRowsWorld {
  const host = createFakeCodeHost();
  substituteCodeHost(host);
  return host.rowsWorld;
}

test("#4080: the declaration yields one lookup per tracker, the second tracker's repository among them", () => {
  const result = declarationFrom(JSON.stringify(TWO_TRACKERS));
  assert.ok("declared" in result);
  assert.deepEqual(result.declared.map((d) => [d.key, d.repo, d.issue]), [["", "a11ign/a11ign", 928], ["agent-org", "a11ign/agent-org", 928]]);
});

test("#4080: a report that exists ONLY in the second tracker's repository is found there", () => {
  const where = declarationFrom(JSON.stringify(TWO_TRACKERS));
  hostPerRepository({ "a11ign/a11ign": "silent", "a11ign/agent-org": "present" });
  const readings = everyTracker.readCiHealthAll(where, AFTER_GRACE);
  assert.deepEqual(readings.map((r) => [r.repo, r.reading.verdict]), [["a11ign/a11ign", VERDICT.SILENT], ["a11ign/agent-org", VERDICT.PRESENT]]);
});

test("#4080: the same issue number in both trackers stays two questions, told apart by repository in the line and in the order's key", () => {
  const where = declarationFrom(JSON.stringify(TWO_TRACKERS));
  hostPerRepository({ "a11ign/a11ign": "silent", "a11ign/agent-org": "silent" });
  const readings = everyTracker.readCiHealthAll(where, AFTER_GRACE);
  const lines = readings.map(({ repo, reading }) => readingLine(reading, repo));
  assert.match(lines[0], /^ci-health liveness \(a11ign\/a11ign\): SILENT/);
  assert.match(lines[1], /^ci-health liveness \(a11ign\/agent-org\): SILENT/);
  const keys = readings.flatMap(({ repo, reading }) => ciHealthOrders(reading, repo).map((o) => o.causeKey));
  assert.equal(new Set(keys).size, 2, "a miss in each tracker is its own order");
});

test("#4080: a lookup refused on the second tracker names that tracker, and the first tracker's reading is still reported", () => {
  const where = declarationFrom(JSON.stringify(TWO_TRACKERS));
  hostPerRepository({ "a11ign/a11ign": "present", "a11ign/agent-org": "refused" });
  const readings = everyTracker.readCiHealthAll(where, AFTER_GRACE);
  assert.equal(readings[0].reading.verdict, VERDICT.PRESENT);
  assert.equal(readings[1].repo, "a11ign/agent-org");
  assert.equal(readings[1].reading.verdict, VERDICT.CANNOT_TELL);
  assert.match(readings[1].reading.detail, /rate limit exceeded/);
  assert.equal(everyTracker.exitFor(readings.map((r) => r.reading)), 2, "one tracker PRESENT does not excuse the other's CANNOT TELL");
});

const exit = (...verdicts: string[]) => everyTracker.exitFor(verdicts.map((verdict) => ({ ...read({}), verdict })));

test("#4080: the exit is the most alarming reading: a finding, then CANNOT TELL, then NOT YET, and only all PRESENT is 0", () => {
  assert.equal(exit(VERDICT.PRESENT), 0);
  assert.equal(exit(VERDICT.PRESENT, VERDICT.NOT_YET), 3);
  assert.equal(exit(VERDICT.NOT_YET, VERDICT.CANNOT_TELL), 2);
  assert.equal(exit(VERDICT.CANNOT_TELL, VERDICT.SILENT), 1);
  assert.equal(exit(VERDICT.PRESENT, VERDICT.NO_COMMENT), 1);
});

test("#4080: with ONE declared tracker the reading, the line and the order are the ones they were before", () => {
  const where = declarationFrom(JSON.stringify({ ...TWO_TRACKERS, tracker: [TWO_TRACKERS.tracker[0]] }));
  hostPerRepository({ "a11ign/a11ign": "silent" });
  const all = everyTracker.readCiHealthAll(where, AFTER_GRACE);
  assert.ok("declared" in where);
  assert.deepEqual(all.map((r) => r.reading), [readCiHealth({ declared: where.declared[0] }, AFTER_GRACE)]);
  const single = all[0].reading;
  assert.match(readingLine(single), /^ci-health liveness: SILENT -- slot /, "no repository in the line when there is nothing to tell apart");
  assert.equal(ciHealthOrders(single)[0].causeKey, "product-manager/ci-health-missing/2026-10-05T06:43:00.000Z/silent", "the key is unchanged");
  assert.equal(everyTracker.exitFor([single]), 1);
});
