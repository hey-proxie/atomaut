/**
 * The CLI test declares its host here, with no triage block. Left to the machine's own config, a project that switches a use on would make the plan file.
 */
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every call to the tracker in this file is the fake code host's (A11-160, step 9) and every `row-file` call an injected fake filer; the CLI cases read a temporary log and never reach `gh`.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, test } from "node:test";
import { confidenceReading } from "./provider-confidence.ts";
import type { ConfidenceReading } from "./provider-confidence.types.ts";
import {
  CLASS_ID, MIN_DECISIONS, MIN_UNDER_FLOOR_SHARE, fileLowConfidence, improvementArgv, improvementBody, improvementTitle, lowConfidenceQuestions, questionVerdict, regionFiles,
  windowText,
} from "./provider-low-confidence.ts";
import type { DecisionCounts, FilerOptions, FilingIo, IoOptions, Line, LineInput, RefusedOutcome, SkippedOutcome, TrackedRow, TrackerOptions } from "./provider-low-confidence.types.ts";
import { bodyFromArgv, fileRefusalReason } from "../row-file/issue-body-and-region-checks.ts";
import { temporaryDirectoryForFile } from "../lib/temporary-fixture.ts";
import { withoutKeys } from "../lib/values/without-keys.ts";
import { HOME_CHECKOUT } from "../project/project-config.ts";
import { forgetActivation, substituteCodeHost } from "../plugins/active.ts";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";
import { fakeRow } from "../plugins/fakes/code-host-rows.ts";

afterEach(() => forgetActivation());

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOW = Date.parse("2026-10-10T08:00:00Z");
const REPO = "a11ign/a11ign";
const SCRIPT = new URL("./provider-low-confidence.ts", import.meta.url).pathname;

const given: Line = { value: "no", confidence: 0.9, fellBack: false };
const under = (confidence = 0.5): Line => ({ value: "no", confidence, fellBack: true, asked: "yes", reason: `yes at ${confidence}, under the floor 0.7` });
const refused: Line = { value: "no", fellBack: true, reason: "the API answered HTTP 422" };
const line = ({ use, question, answer, at = NOW - HOUR }: LineInput): Line =>
  ({ use, id: "row-1", fields: ["title"], questions: [question], answers: { [question]: answer }, via: "jev", fellBack: answer.fellBack, at });

/**
 * The keys of the questions that are low in the decisions a test makes of the `score` question of the routing use.
 * @param counts how many decisions, and how many of each kind
 */
const lowKeysOf = (counts: DecisionCounts): string[] => keysOf(readingOf(decisions("model-routing", "score", counts)));
/**
 * `total` decisions of one question, `held` of them held back by the floor and `refusals` of them refused; the rest are answered at the floor or over it.
 * @param use the use the decisions belong to
 * @param question the question they answered
 * @param counts how many decisions, and how many of each kind
 * @param counts.total the decisions made
 * @param counts.held the decisions held back by the floor
 * @param counts.refusals the decisions that were refused
 */
function decisions(use: string, question: string, { total, held, refusals = 0 }: DecisionCounts): Line[] {
  return Array.from({ length: total }, (_, i) => line({ use, question, answer: i < held ? under() : (i < held + refusals ? refused : given) }));
}
const readingOf = (lines: Line[], windowMs = DAY): ConfidenceReading => confidenceReading(lines, { now: NOW, windowMs });
const keysOf = (reading: ConfidenceReading): string[] => lowConfidenceQuestions(reading).map((row) => `${row.use}/${row.question}`);

test("the constants are the row's: 20 decisions and MORE than 30%", () => {
  assert.equal(MIN_DECISIONS, 20);
  assert.equal(MIN_UNDER_FLOOR_SHARE, 0.3);
  assert.equal(CLASS_ID, "provider-low-confidence");
});

test("19 decisions at 100% under the floor is not a question worth a row, and its 20-decision twin is", () => {
  assert.deepEqual(lowKeysOf({ total: 19, held: 19 }), []);
  assert.deepEqual(lowKeysOf({ total: 20, held: 20 }), ["model-routing/score"]);
});

test("20 decisions at EXACTLY 30% is not, and 20 at 35% is: the share is exclusive", () => {
  assert.deepEqual(lowKeysOf({ total: 20, held: 6 }), []);
  assert.deepEqual(lowKeysOf({ total: 20, held: 7 }), ["model-routing/score"]);
});

test("the edges move with the options a caller names, so they are the two numbers and not two copies of them", () => {
  const reading = readingOf(decisions("model-routing", "score", { total: 10, held: 6 }));
  assert.deepEqual(lowConfidenceQuestions(reading), []);
  assert.equal(lowConfidenceQuestions(reading, { minDecisions: 10 }).length, 1);
  assert.deepEqual(lowConfidenceQuestions(reading, { minDecisions: 10, share: 0.6 }), []);
});

test("a refusal, a 422 or a timeout is not low confidence: 20 decisions with 10 refused and none under the floor files nothing, and the same 10 under the floor does", () => {
  assert.deepEqual(lowKeysOf({ total: 20, held: 0, refusals: 10 }), []);
  assert.deepEqual(lowKeysOf({ total: 20, held: 10 }), ["model-routing/score"]);
});

test("decisions older than the window are not counted: the same 20 are low inside it and nothing outside it", () => {
  const old = decisions("model-routing", "score", { total: 20, held: 20 }).map((decision) => ({ ...decision, at: NOW - 2 * DAY }));
  assert.deepEqual(keysOf(readingOf(old)), []);
  assert.deepEqual(keysOf(readingOf(old, 3 * DAY)), ["model-routing/score"]);
});

test("two questions of one use are two rows' worth, each judged on its own decisions", () => {
  const lines = [...decisions("model-routing", "score", { total: 20, held: 10 }), ...decisions("model-routing", "mechanical", { total: 20, held: 1 })];
  assert.deepEqual(keysOf(readingOf(lines)), ["model-routing/score"]);
});

const LOW = decisions("model-routing", "score", { total: 24, held: 10 });
const TWO_LOW = [...LOW, ...decisions("model-routing", "subsystems", { total: 22, held: 15 })];

const ON = new Set(["model-routing"]);
const io = ({ tracked, fileRow, uses = ON }: IoOptions): FilingIo =>
  ({ uses, run: tracked.run, repo: REPO, fileRow: fileRow.fileRow });

/**
 * Files the low questions of a reading with the tracker and filer given, and answers what each came to.
 * @param reading the decision log's reading for the window
 * @param options the tracker, the filer and the uses switched on
 */
const fileWith = (reading: ConfidenceReading, options: IoOptions) => fileLowConfidence(reading, io(options));

function filer({ refuse = "" }: FilerOptions = {}) {
  const argvs: string[][] = [];
  const fileRow = (argv: string[]) => {
    argvs.push(argv);
    if (refuse) throw Object.assign(new Error("Command failed: row-file\nsecond line"), { stderr: `\n${refuse}\nsecond line\n` });
    return `warning: a line before the url\nhttps://github.com/${REPO}/issues/${5000 + argvs.length - 1}\n`;
  };
  return { fileRow, argvs };
}

/**
 * A tracker: the fake code host in place with `rows` as the rows of its world that carry the class label, OPEN and CLOSED alike, as the code host lists them.
 * `world.calls` is what the code host was asked to read, and `world.labelsCreated` the label the filing made sure of. The `run` it hands the filing is the
 * runner the live tool would hand the code host: the fake acts on its world and never calls it, so it throws if it ever is.
 * @param rows the tracked rows that carry the class label
 * @param options the listing's options
 * @param options.listFails when set, the listing refuses with this message
 */
function tracker(rows: TrackedRow[], { listFails = "" }: TrackerOptions = {}) {
  const host = createFakeCodeHost();
  substituteCodeHost(host);
  const { rowsWorld: world } = host;
  for (const row of rows) world.rows.set(row.number, fakeRow(world, row.number, { title: row.title, state: row.state as "OPEN" | "CLOSED", closedAt: row.closedAt, labels: [`class:${CLASS_ID}`] }));
  if (listFails) world.failures.set("labelledRowsOf", new Error(listFails));
  const run = (): string => { throw new Error("the fake code host runs nothing"); };
  return { run, world };
}
const openRow = (question: string, number = 4800): TrackedRow =>
  ({ number, title: improvementTitle({ use: "model-routing", question }), state: "OPEN", closedAt: null });
const closedRow = (closedAt: number): TrackedRow =>
  ({ number: 4700, title: improvementTitle({ use: "model-routing", question: "score" }), state: "CLOSED", closedAt: new Date(closedAt).toISOString() });

test("ONE row is filed for a low question, and it names the question, its share, its mean and median, the window and the method", () => {
  const fakeTracker = tracker([]);
  const fakeFiler = filer();
  const outcomes = fileLowConfidence(readingOf(LOW), io({ tracked: fakeTracker, fileRow: fakeFiler }));
  assert.deepEqual(outcomes, { "model-routing/score": { filed: "#5000" } });
  assert.deepEqual(fakeTracker.world.labelsCreated, [`class:${CLASS_ID}`], "the class label was made sure of before the row was filed");
  assert.equal(fakeFiler.argvs.length, 1);
  const body = bodyFromArgv(fakeFiler.argvs[0]) as string;
  assert.match(body, /model-routing\/score/);
  assert.match(body, /10 of 24 decisions \(42%\)/);
  assert.match(body, /mean confidence of 0\.7\d and a median of 0\.9/);
  assert.match(body, /2026-10-09T08:00:00\.000Z and 2026-10-10T08:00:00\.000Z/);
  for (const part of ["`what`, `not_for` and `examples`", "`levels`", "closed rows", "MAX_STATE_BYTES", "`confidence` page"]) assert.ok(body.includes(part), `the method names ${part}`);
  assert.ok(fakeFiler.argvs[0].includes(`class:${CLASS_ID}`), "carries the class label");
  assert.ok(!fakeFiler.argvs[0].includes("--kind"), "an improvement is not a defect, so it owes no Class: line");
});

test("two low questions file two rows, and a question that is not low files none", () => {
  const fakeFiler = filer();
  const outcomes = fileLowConfidence(readingOf([...TWO_LOW, ...decisions("model-routing", "mechanical", { total: 30, held: 1 })]), io({ tracked: tracker([]), fileRow: fakeFiler }));
  assert.deepEqual(Object.keys(outcomes).toSorted((a, b) => Number(a > b) - Number(a < b)), ["model-routing/score", "model-routing/subsystems"]);
  assert.deepEqual(fakeFiler.argvs.map((argv) => argv[argv.indexOf("--title") + 1]).toSorted((a, b) => Number(a > b) - Number(a < b)), [improvementTitle({ use: "model-routing", question: "score" }), improvementTitle({ use: "model-routing", question: "subsystems" })]);
});

test("NO SECOND ROW while one is open: the open row's question is skipped and its neighbour is still filed", () => {
  const fakeFiler = filer();
  const outcomes = fileWith(readingOf(TWO_LOW), { tracked: tracker([openRow("score")]), fileRow: fakeFiler });
  assert.deepEqual(outcomes["model-routing/score"], { skipped: "#4800 is open for it" });
  assert.deepEqual(outcomes["model-routing/subsystems"], { filed: "#5000" });
  assert.equal(fakeFiler.argvs.length, 1);
  assert.deepEqual(fileWith(readingOf(LOW), { tracked: tracker([]), fileRow: filer() }), { "model-routing/score": { filed: "#5000" } });
});

test("a row open for ANOTHER question, or a closed one from before the window, does not hold this question back", () => {
  const fakeFiler = filer();
  const rows = [openRow("subsystems"), closedRow(NOW - 3 * DAY)];
  assert.deepEqual(fileWith(readingOf(LOW), { tracked: tracker(rows), fileRow: fakeFiler }), { "model-routing/score": { filed: "#5000" } });
});

test("a row that CLOSED inside the window holds the question back, because the window still holds the decisions that made it low", () => {
  const fakeFiler = filer();
  const outcomes = fileWith(readingOf(LOW), { tracked: tracker([closedRow(NOW - 2 * HOUR)]), fileRow: fakeFiler });
  assert.match((outcomes["model-routing/score"] as SkippedOutcome).skipped, /#4700 closed inside the window/);
  assert.equal(fakeFiler.argvs.length, 0);
});

test("a tracker that cannot be read files nothing: not seeing an open row is not seeing none", () => {
  const fakeFiler = filer();
  const outcomes = fileLowConfidence(readingOf(LOW), io({ tracked: tracker([], { listFails: "HTTP 502" }), fileRow: fakeFiler }));
  assert.match((outcomes["model-routing/score"] as RefusedOutcome).refused, /no open row could be ruled out: HTTP 502/);
  assert.equal(fakeFiler.argvs.length, 0);
});

test("a listing that filled its limit is refused, never read as the whole", () => {
  const many = Array.from({ length: 200 }, (_, i) => openRow(`other-${i}`, 100 + i));
  const fakeFiler = filer();
  const outcomes = fileLowConfidence(readingOf(LOW), io({ tracked: tracker(many), fileRow: fakeFiler }));
  assert.match((outcomes["model-routing/score"] as RefusedOutcome).refused, /limit/);
  assert.equal(fakeFiler.argvs.length, 0);
});

test("a refusal by row-file is that question's `refused`, its first non-empty stderr line, and the next run tries again", () => {
  const fakeFiler = filer({ refuse: "row-file: REFUSING to file -- a title an open row already has" });
  const outcomes = fileLowConfidence(readingOf(LOW), io({ tracked: tracker([]), fileRow: fakeFiler }));
  assert.deepEqual(outcomes, { "model-routing/score": { refused: "row-file: REFUSING to file -- a title an open row already has" } });
});

test("NO PROVIDER, NO FILING, NO NOISE: with no use switched on, nothing is filed and gh is not asked anything", () => {
  const fakeTracker = tracker([]);
  const fakeFiler = filer();
  assert.deepEqual(fileWith(readingOf(TWO_LOW), { tracked: fakeTracker, fileRow: fakeFiler, uses: new Set() }), {});
  assert.deepEqual([fakeTracker.world.calls, fakeTracker.world.labelsCreated], [[], []], "the code host was not touched");
  assert.equal(fakeFiler.argvs.length, 0);
  const outcomes = fileWith(readingOf(TWO_LOW), { tracked: tracker([]), fileRow: filer() });
  assert.equal(Object.keys(outcomes).length, 2);
});

test("a use that is switched off is not filed even when another is on, and an empty reading asks gh nothing", () => {
  const fakeTracker = tracker([]);
  const fakeFiler = filer();
  const lines = [...decisions("wake-triage", "route", { total: 30, held: 20 }), ...decisions("model-routing", "score", { total: 30, held: 2 })];
  assert.deepEqual(fileWith(readingOf(lines), { tracked: fakeTracker, fileRow: fakeFiler }), {});
  assert.deepEqual([fakeTracker.world.calls, fakeTracker.world.labelsCreated], [[], []], "no candidate of an on use, so the tracker is not read");
  const onlyWake = fileWith(readingOf(lines), { tracked: tracker([]), fileRow: filer(), uses: new Set(["wake-triage"]) });
  assert.deepEqual(Object.keys(onlyWake), ["wake-triage/route"]);
  assert.deepEqual(fileWith(readingOf([]), { tracked: fakeTracker, fileRow: fakeFiler }), {});
});

test("the Region names files that exist, keyed because they are in another repository, for every use the provider has", () => {
  const root = new URL("../../", import.meta.url).pathname;
  for (const use of ["model-routing", "wake-triage", "ci-failure-class", "failure-class-match", "duplicate-row", "review-depth"]) assertRegionNamesRealFiles(root, use);
  assert.deepEqual(regionFiles("some-future-use"), ["src/decisions/decision-provider.ts", "src/decisions/decision-provider.test.ts"]);
});

function assertRegionNamesRealFiles(root: string, use: string): void {
  const files = regionFiles(use);
  assert.ok(files.length >= 4, `${use} names its module, its test and the adapter's`);
  for (const file of files) assert.ok(existsSync(join(root, file)), `${use}: ${file} is not in this repository`);
}

test("the body and argv pass row-file's OWN validators, so the filer is not refused for its shape", () => {
  const reading = readingOf(LOW);
  const [row] = lowConfidenceQuestions(reading);
  const argv = improvementArgv(row, reading);
  const project = temporaryDirectoryForFile("provider-low-confidence-cwd-");
  mkdirSync(join(project, ".agent-org"));
  assertBodyPassesRowFile(project, argv);
});

function assertBodyPassesRowFile(project: string, argv: string[]): void {
  const before = process.cwd();
  try {
    process.chdir(project);
    assert.equal(fileRefusalReason(bodyFromArgv(argv)), null, "the body names a Region, an Acceptance and an Open-check that row-file accepts");
  } finally {
    process.chdir(before);
  }
}

test("the Open-check is pasted from the formatter, the Acceptance names the question's own tests, and the done-when check is the --question command", () => {
  const reading = readingOf(LOW);
  const [row] = lowConfidenceQuestions(reading);
  const body = improvementBody(row, reading);
  assert.match(body, /\$ node src\/decisions\/provider-confidence\.ts --since 1d\nProvider confidence, /);
  assert.match(body, /pnpm exec rstest run --config scripts\/rstest\/rstest\.config\.\* src\/routes\/engineer-route\.test\.ts src\/decisions\/decision-provider\.test\.ts/);
  assert.doesNotMatch(body, /\bnpx\b|\bnpm (run|ci|install|test|exec)/, "the tool's remedies say pnpm (remedies-say-pnpm.test.ts)");
  assert.match(body, /node src\/decisions\/provider-low-confidence\.ts --question=model-routing\/score` run with `--since` set to a window that starts AFTER that release/);
});

test("the window is spelled the way `--since` reads it back", () => {
  const spans = [HOUR, 6 * HOUR, DAY, 7 * DAY].map((windowMs) => windowText(readingOf([], windowMs)));
  assert.deepEqual(spans, ["1h", "6h", "1d", "7d"]);
});

test("a question is settled only with at least 20 decisions at or under 30%: too few is not settled, and not asked is not settled", () => {
  const verdict = (total: number, held: number) => questionVerdict(readingOf(decisions("model-routing", "score", { total, held })), "model-routing/score").verdict;
  assert.equal(verdict(20, 6), "settled");
  assert.equal(verdict(20, 7), "still-low");
  assert.equal(verdict(19, 0), "too-few");
  assert.equal(questionVerdict(readingOf([]), "model-routing/score").verdict, "not-asked");
});

function cli(arguments_: string[], environment: Record<string, string> = {}) {
  const rest = withoutKeys(process.env, "ATOMAUT_HOST");
  const result = spawnSync(process.execPath, [SCRIPT, ...arguments_], { encoding: "utf8", env: { ...rest, ...environment } });
  return { status: result.status, out: result.stdout, err: result.stderr };
}

test("the command's --question exits 0 when settled, 1 when still low and 2 when it cannot say; and with no provider the plan files nothing and says why", () => {
  const directory = temporaryDirectoryForFile("provider-low-confidence-cli-");
  const log = join(directory, "decisions");
  const at = Date.now() - HOUR;
  const lines = [...decisions("model-routing", "score", { total: 24, held: 10 }), ...decisions("model-routing", "mechanical", { total: 24, held: 1 }), ...decisions("model-routing", "few", { total: 5, held: 5 })]
    .map((decision) => JSON.stringify({ ...decision, at }));
  writeFileSync(log, `${lines.join("\n")}\n`);
  const check = (key: string) => cli([`--question=${key}`, "--since=1d", `--log=${log}`]);
  assert.equal(check("model-routing/mechanical").status, 0);
  assert.match(check("model-routing/mechanical").out, /settled: 1 of 24/);
  assert.equal(check("model-routing/score").status, 1);
  assert.equal(check("model-routing/few").status, 2);
  assert.equal(check("model-routing/never-asked").status, 2);
  const noProvider = join(directory, "no-provider-host.json");
  writeFileSync(noProvider, JSON.stringify({
    schema: 1, home: directory, binDir: join(directory, "bin"), primary: "a", projects: [{ id: "a", checkout: HOME_CHECKOUT }],
    gh: { workers: join(directory, "w"), leads: join(directory, "l"), leadsHeader: [], leadsWorkspaces: [] },
  }));
  const plan = cli(["--since=1d", `--log=${log}`], { ATOMAUT_HOST: noProvider });
  assert.equal(plan.status, 0);
  assert.match(plan.out, /No decision provider is declared, or no use is switched on: nothing is asked and nothing is filed\./);
  assert.doesNotMatch(plan.out, /WOULD FILE/, "10 of 24 under the floor is over the bar, so only the missing provider keeps this plan from filing");
  assert.equal(cli(["--bogus"]).status !== 0, true, "an unknown flag is refused");
});
