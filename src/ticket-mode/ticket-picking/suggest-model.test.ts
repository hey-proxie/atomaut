import assert from "node:assert/strict";
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import type { OutcomeRecord } from "../outcomes/index.types.ts";
import { appendOutcome, outcomeRecordOf, outcomesPath } from "../outcomes/outcome-record.ts";
import { kindOf, suggestionOf, suggestionView } from "./suggest-model.ts";
import type { RunCounts, RunOf } from "./suggest-model.types.ts";

const AT = Date.UTC(2026, 10, 14, 12);
const DEPS = { repo: "agent-org", labels: ["dependency-update"] };
const APPROVED = ["convinced"];
const SENT_BACK = ["not-convinced", "convinced"];

/**
 * `passed` runs approved at their first review and `failed` runs sent back by it, on `model`/`effort`, numbered from `from`.
 * @param model the model the runs used
 * @param effort the effort level the runs used
 * @param options how many runs were approved and sent back, the first run's pull request, and the fields that differ from the defaults of each run's record
 * @param options.passed how many runs are approved at their first review
 * @param options.failed how many runs are sent back at their first review
 * @param options.from the number of the first run's pull request
 */
function runs(model: string, effort: string, { passed, failed, from = 0, ...extra }: Readonly<RunCounts & Partial<RunOf>>): OutcomeRecord[] {
  return Array.from({ length: passed + failed }, (_, at) => runOf({ pullNumber: from + at, model, effort, verdicts: at < passed ? APPROVED : SENT_BACK, ...extra }));
}

/**
 * One run's record: one round that opened a pull request, and the reviewer's `verdicts` on it, in order. No verdict is a run the reviewer has not reviewed.
 * @param run the run to record
 * @param run.pullNumber the number of its pull request
 * @param run.model the model it ran on
 * @param run.effort the effort level it ran at
 * @param run.verdicts the reviewer's verdicts on its pull request, in order
 * @param run.repos the repositories of its ticket
 * @param run.labels the labels of its ticket
 */
function runOf({ pullNumber, model, effort, verdicts, repos = ["agent-org"], labels = ["dependency-update"] }: RunOf): OutcomeRecord {
  const pr = `https://github.com/a11ign/agent-org/pull/${pullNumber}`;
  const reviews = verdicts.map((verdict, at) => ({ pr, head: `h${at}`, verdict, posted: AT + at, at: AT + at }));
  return outcomeRecordOf({ ticket: `A11-${pullNumber}`, model, effort, repos, labels, prs: [pr] }, { since: AT - 10_000, rounds: [{ startedAt: AT - 5000, endedAt: AT, outcome: "ready-pr", tokens: {} }], reviews });
}

test("31 past dependency-update runs in atomaut on sonnet/medium, 94% first pass, suggest sonnet/medium with its rate and n", () => {
  const records = [...runs("sonnet", "medium", { passed: 29, failed: 2 }), ...runs("opus", "high", { passed: 20, failed: 5, from: 100 })];
  const suggestion = suggestionOf(records, [DEPS], { minSample: 20 });
  assert.deepEqual(suggestion, {
    model: "sonnet", effort: "medium", firstPass: 94, n: 31, label: "dependency-update", repo: "agent-org", reason: "94% first-pass, n=31, on dependency-update tickets in agent-org",
  });
});

test("fewer past runs of the kind than the minimum sample size suggest nothing", () => {
  const records = runs("sonnet", "medium", { passed: 18, failed: 1 });
  assert.equal(suggestionOf(records, [DEPS], { minSample: 20 }), null);
  assert.equal(suggestionOf(records, [DEPS], { minSample: 19 })?.n, 19, "the same runs at the minimum do");
});

test("only runs of the ticket's repository and label are counted", () => {
  const records = [...runs("sonnet", "medium", { passed: 10, failed: 0 }), ...runs("sonnet", "medium", { passed: 10, failed: 0, from: 100, repos: ["control"] }), ...runs("sonnet", "medium", { passed: 10, failed: 0, from: 200, labels: ["bug"] })];
  assert.equal(suggestionOf(records, [DEPS], { minSample: 10 })?.n, 10);
  assert.equal(suggestionOf(records, [DEPS], { minSample: 11 }), null);
});

test("a tie in first-pass rate goes to the larger sample", () => {
  const records = [...runs("sonnet", "medium", { passed: 10, failed: 0 }), ...runs("opus", "high", { passed: 12, failed: 0, from: 100 })];
  assert.deepEqual(suggestionOf(records, [DEPS], { minSample: 10 })?.model, "opus");
});

test("a batch is suggested for only when its tickets share a repository and a label", () => {
  const records = runs("sonnet", "medium", { passed: 10, failed: 0 });
  const options = { minSample: 10 };
  assert.equal(suggestionOf(records, [DEPS, { repo: "agent-org", labels: ["bug", "dependency-update"] }], options)?.label, "dependency-update");
  assert.equal(suggestionOf(records, [DEPS, { repo: "control", labels: ["dependency-update"] }], options), null);
  assert.equal(suggestionOf(records, [DEPS, { repo: "agent-org", labels: ["bug"] }], options), null);
  assert.equal(suggestionOf(records, [{ repo: null, labels: ["dependency-update"] }], options), null, "a ticket whose repository is unknown");
});

test("a run is counted once, by its latest record", () => {
  const first = runOf({ pullNumber: 1, model: "sonnet", effort: "medium", verdicts: ["not-convinced"] });
  const later = runOf({ pullNumber: 1, model: "sonnet", effort: "medium", verdicts: SENT_BACK });
  assert.deepEqual(suggestionOf([first, later], [DEPS], { minSample: 1 })?.reason, "0% first-pass, n=1, on dependency-update tickets in agent-org");
});

test("first pass is the Outcomes view's: approved at the first review; a run the reviewer has not reviewed is not counted", () => {
  const records = [...runs("sonnet", "medium", { passed: 3, failed: 1 }), ...runs("sonnet", "medium", { passed: 0, failed: 0 }), runOf({ pullNumber: 50, model: "sonnet", effort: "medium", verdicts: [] })];
  const suggestion = suggestionOf(records, [DEPS], { minSample: 1 });
  assert.deepEqual([suggestion?.firstPass, suggestion?.n], [75, 4], "the unreviewed run is in neither the rate nor n");
  assert.equal(suggestionOf([runOf({ pullNumber: 50, model: "sonnet", effort: "medium", verdicts: [] })], [DEPS], { minSample: 1 }), null);
});

const ticket = (over: Partial<Ticket>): Pick<Ticket, "projectSummary" | "description" | "labels"> => ({ description: "", labels: [], ...over });

test("a ticket's repository is its project's, else its description's Repository line, and only one of this machine's clones", () => {
  const clones = ["agent-org", "control"];
  assert.equal(kindOf(ticket({ projectSummary: "github.com/a11ign/control" }), clones).repo, "control");
  assert.equal(kindOf(ticket({ description: "Body.\n\n**Repository:** agent-org" }), clones).repo, "agent-org");
  assert.equal(kindOf(ticket({ projectSummary: "github.com/a11ign/control", description: "**Repository:** agent-org" }), clones).repo, "control", "the project's wins");
  assert.equal(kindOf(ticket({ description: "**Repository:** elsewhere" }), clones).repo, null);
  assert.deepEqual(kindOf(ticket({ labels: [{ name: "dependency-update", group: null }] }), clones).labels, ["dependency-update"]);
});

const fullTicket = (labels: readonly string[]): Ticket => ({
  key: "A11-9", title: "A11-9", description: "**Repository:** agent-org", url: "", branch: "", status: "Todo", statusOrder: 0, team: "A11", project: null, priority: 0, parent: null,
  labels: labels.map((name) => ({ name, group: null })),
});

test("the route's answer reads the outcome log in the state dir, and an unreadable log is an error, not no suggestion", () => {
  const stateDirectory = temporaryDirectory("suggest-");
  const records = runs("sonnet", "medium", { passed: 2, failed: 0 });
  for (const record of records) appendOutcome(outcomesPath(stateDirectory), record);
  const input = { stateDir: stateDirectory, clones: ["agent-org"], minSample: 2 };
  assert.equal(suggestionView({ ...input, tickets: [fullTicket(["dependency-update"])] }).suggestion?.reason, "100% first-pass, n=2, on dependency-update tickets in agent-org");
  assert.deepEqual(suggestionView({ ...input, tickets: [] }), { suggestion: null });
  appendFileSync(outcomesPath(stateDirectory), "not json\n");
  assert.throws(() => suggestionView({ ...input, tickets: [fullTicket(["dependency-update"])] }), /line 3 of the outcome log .* is not JSON/);
  assert.deepEqual(suggestionView({ ...input, tickets: [fullTicket([])] }), { suggestion: null }, "a ticket with no label has no kind, so the log is not read");
});

test("no outcome log yet suggests nothing", () => {
  const stateDirectory = temporaryDirectory("suggest-");
  mkdirSync(dirname(outcomesPath(stateDirectory)), { recursive: true });
  assert.deepEqual(suggestionView({ stateDir: stateDirectory, tickets: [fullTicket(["dependency-update"])], clones: ["agent-org"], minSample: 1 }), { suggestion: null });
});

test("the log is parsed again once it grows, so a run that ended since the last ask is counted", () => {
  const stateDirectory = temporaryDirectory("suggest-");
  const [first, second] = runs("sonnet", "medium", { passed: 2, failed: 0 });
  appendOutcome(outcomesPath(stateDirectory), first!);
  const input = { stateDir: stateDirectory, tickets: [fullTicket(["dependency-update"])], clones: ["agent-org"], minSample: 1 };
  assert.equal(suggestionView(input).suggestion?.n, 1);
  appendOutcome(outcomesPath(stateDirectory), second!);
  assert.equal(suggestionView(input).suggestion?.n, 2);
});
