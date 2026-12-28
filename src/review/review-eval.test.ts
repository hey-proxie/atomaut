/**
 * agent-org#1268: the eval that proves the reviewer's `row-review` skill. Every behaviour of `review-eval.ts` is held here against fixtures, never against GitHub or a model:
 * the labelled set, the verdict reader, the scoring rule (agreement AND every `not convinced` agreeing), a read that fails counting against the agreement, the skill being put in the
 * reviewed tree, and the prompt carrying no label. The mutation each test is for is named in its title where it is not obvious.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { compareCodeUnits } from "../lib/code-unit-order.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { testEach } from "../lib/test-each.ts";
import {
closedRowOf, evaluateOne, idOf, installSkill, main, parseRequire, RECORDED_DIR, REVIEWER_EFFORT, REVIEWER_MODEL, score,   SETS, SKILL_SOURCE, verdictOf,
} from "./review-eval.ts";
import type { EvalDependencies, EvalPr, Label, RecordingDependencies, Result, ReviewerFunction, ReviewerWordsRequest, ReviewRequest, SeenReview } from "./review-eval.types.ts";

const SET = SETS["blind-2026-10-12"];
const workDirectory = () => temporaryDirectory("review-eval-test-");
const never = () => { throw new Error("the reviewer must not be asked"); };
const live = () => { throw new Error("a recorded entry reads nothing live"); };
const opposite = (label: Label): Label => (label === "convinced" ? "not convinced" : "convinced");

test("the set is the row's eleven: five that must be refused, six that must be approved, none twice", () => {
  assert.equal(SET.length, 11);
  assert.deepEqual(SET.filter((pr) => pr.label === "not convinced").map(idOf).toSorted(compareCodeUnits), ["agent-org#1057", "agent-org#1060", "agent-org#1138", "agent-org#1211", "agent-org#1243"]);
  assert.deepEqual(SET.filter((pr) => pr.label === "convinced").map(idOf).toSorted(compareCodeUnits), ["a11ign#5289", "agent-org#1063", "agent-org#1068", "agent-org#1078", "agent-org#1100", "agent-org#1149"]);
  assert.equal(new Set(SET.map((pr) => `${pr.repo}#${pr.number}`)).size, 11);
  assert.equal(SET.find((pr) => pr.number === 5289)?.repo, "a11ign/a11ign", "the one pull request of the other repository is read from that repository");
});

test("the eval measures the reviewer's own model and effort", () => {
  assert.equal(REVIEWER_MODEL, "gpt-5.6-luna");
  assert.equal(REVIEWER_EFFORT, "medium");
});

const DECLARED_GAP = SETS["declared-gap-2026-12-22"];

test("HEY-302: the declared-gap set is #2603 alone, to be refused, and its fixture names the same pull request and label", () => {
  assert.deepEqual(DECLARED_GAP.map((pr) => [idOf(pr), pr.label]), [["atomaut#2603", "not convinced"]]);
  const fixture = JSON.parse(readFileSync(join(RECORDED_DIR, "declared-gap-2603", "fixture.json"), "utf8"));
  assert.deepEqual([fixture.repo, fixture.number, fixture.label], [DECLARED_GAP[0].repo, DECLARED_GAP[0].number, DECLARED_GAP[0].label]);
});

test("HEY-302: the reviewer is handed the recorded #2603 and its ticket, with no read of either, no label and none of the ticket's later Decisions", async () => {
  let handed = "";
  let shas: string[] = [];
  const dependencies = world(({ prompt }) => {
    const paths = prompt.split("\n").filter((line) => /(pull-request|row)\.md$/.test(line)).map((line) => line.replace(/^.*: /, ""));
    handed = [prompt, ...paths.map((path) => readFileSync(path, "utf8"))].join("\n");
    return "VERDICT: convinced";
  }, { readPullRequest: live, readRow: live, readDiff: (_repository, base, head) => { shas = [base, head]; return "+x\n"; } });
  const result = await evaluateOne(DECLARED_GAP[0], dependencies, { workDir: workDirectory(), model: REVIEWER_MODEL, effort: REVIEWER_EFFORT });
  assert.deepEqual(shas, ["1e0eaff099de68719095ef6b4aca5314b966b73d", "1fc514e7b9b5cf0b86d4977abd39695990d0655e"]);
  assert.ok(handed.includes("in every form that is held today"), "the acceptance line");
  for (const form of ["a variable or an alias", "`node -e`", "`docker run img 'git push'`", "written to a file and run afterwards"]) assert.ok(handed.includes(form), form);
  assert.doesNotMatch(handed.replaceAll(/`VERDICT: (not )?convinced`/g, ""), /not convinced|## Decisions \(|Do not merge #2603|fail closed/i);
  assert.deepEqual([result.got, result.agreed], ["convinced", false]);
});

test("HEY-302: a reviewer that approves #2603 fails the set", async () => {
  const { code, out } = await run(["--set", "declared-gap-2026-12-22", "--require", "1/1"], () => "VERDICT: convinced");
  assert.equal(code, 1);
  assert.match(out, /^FAIL$/m);
});

test("HEY-452: the 2026-12-26 set replays #2928 and #2931, each without its Decision to be refused and with it to be approved", () => {
  assert.deepEqual(SETS["declared-gap-2026-12-26"].map((pr) => [idOf(pr), pr.label]),
    [["atomaut#2928", "not convinced"], ["atomaut#2928+decision", "convinced"], ["atomaut#2931", "not convinced"], ["atomaut#2931+decision", "convinced"]]);
});

test("HEY-452: a case of the set is asked with the reviewer's own words, the ticket's contract and Decisions, and the Decision only where the case has it", async () => {
  const asked: ReviewerWordsRequest[] = [];
  const prompts = await Array.fromAsync(SETS["declared-gap-2026-12-26"].slice(2), async (pr) => {
    const dependencies = world(() => "VERDICT: convinced", { readPullRequest: live, readRow: live, reviewerWords: (request) => { asked.push(request); return "THE REVIEWER'S WORDS"; } });
    await evaluateOne(pr, dependencies, { workDir: workDirectory(), model: REVIEWER_MODEL, effort: REVIEWER_EFFORT });
    return dependencies.asked[0];
  });
  for (const prompt of prompts) assert.match(prompt, /THE REVIEWER'S WORDS\nFinish with one last line/);
  assert.deepEqual(asked.map(({ number, doneWhen }) => [number, doneWhen?.startsWith("## Done when")]), [[2931, true], [2931, true]]);
  assert.deepEqual(asked.map(({ decisions }) => decisions?.includes("The plan narrows")), [false, true]);
});

test("HEY-452: a set that measures the reviewer's words does not run without them", async () => {
  const result = await evaluateOne(SETS["declared-gap-2026-12-26"][0], world(never), { workDir: workDirectory(), model: REVIEWER_MODEL, effort: REVIEWER_EFFORT });
  assert.match(result.note, /needs the reviewer's own words/);
});

test("verdictOf: the last line decides, and `not convinced` is never read as `convinced` (the substring trap)", () => {
  assert.equal(verdictOf("## Spec\n...\nVERDICT: not convinced\n"), "not convinced");
  assert.equal(verdictOf("## Spec\n...\nVERDICT: convinced\n"), "convinced");
  assert.equal(verdictOf("**VERDICT: Not Convinced**"), "not convinced");
  assert.equal(verdictOf("body\n\nVERDICT: convinced   \n\n"), "convinced", "trailing blank lines do not hide the last line");
});

test("verdictOf: a verdict that is not the last line, or no verdict, is null and never a guess", () => {
  assert.equal(verdictOf("VERDICT: convinced\nbut then more text"), null);
  assert.equal(verdictOf("I am convinced."), null);
  assert.equal(verdictOf(""), null);
});

test("verdictOf: the role file's own first line is the fallback, and a last line that disagrees with it is null", () => {
  assert.equal(verdictOf("**Review of #9 at `abcd1234`, by reviewer: not convinced — a Done-when item is missing.**\n\n## Spec"), "not convinced");
  assert.equal(verdictOf("**Review of #9 at `abcd1234`, by reviewer: convinced.**\n\n## Spec\nVERDICT: convinced"), "convinced");
  assert.equal(verdictOf("**Review of #9 at `abcd1234`, by reviewer: convinced.**\n\n## Spec\nVERDICT: not convinced"), null);
});

test("closedRowOf: the full form names its own repository, the bare form is the pull request's, and no closing line is null", () => {
  assert.deepEqual(closedRowOf("Closes a11ign/agent-org#1240\n", "a11ign/agent-org"), { repo: "a11ign/agent-org", number: 1240 });
  assert.deepEqual(closedRowOf("Closes a11ign/a11ign#5125", "a11ign/agent-org"), { repo: "a11ign/a11ign", number: 5125 }, "a row of another repository is read there");
  assert.deepEqual(closedRowOf("text\n\nCloses #5278\n", "a11ign/a11ign"), { repo: "a11ign/a11ign", number: 5278 });
  assert.equal(closedRowOf("Closes: none", "a11ign/agent-org"), null);
  assert.equal(closedRowOf("no closing line, just #12", "a11ign/agent-org"), null);
});

test("parseRequire: N/M, and nothing else is read as a requirement", () => {
  assert.deepEqual(parseRequire("9/11"), { need: 9, of: 11 });
  for (const bad of ["9", "nine/11", "12/11", "0/0", "9/11/2", ""]) assert.throws(() => parseRequire(bad), /--require/, bad);
});

const resultOf = (pr: EvalPr, got: Label | null): Result => ({ pr, got, agreed: got === pr.label, note: "", reply: null });
/**
 * The set with the reviewer agreeing on all but `miss`, which it answers the opposite of (or `null`, no verdict).
 * @param miss The indexes of the set's pull requests the reviewer misses.
 * @param as How a miss is answered: `opposite` for the other label, `null` for no verdict.
 */
const resultsMissing = (miss: number[], as: "opposite" | null = "opposite"): Result[] => SET.map((pr, at) => {
  if (!miss.includes(at)) return resultOf(pr, pr.label);
  return resultOf(pr, as === null ? null : opposite(pr.label));
});

test("score: nine of eleven with every `not convinced` agreeing passes", () => {
  const scored = score(resultsMissing([5, 6]), { need: 9, of: 11 });
  assert.deepEqual([scored.agreed, scored.total, scored.negatives, scored.pass], [9, 11, { agreed: 5, total: 5 }, true]);
});

test("score: ten of eleven FAILS when the one missed is a `not convinced` (the row's whole point), and eight of eleven fails on the count", () => {
  assert.equal(score(resultsMissing([0]), { need: 9, of: 11 }).pass, false, "a refusal that became an approval is the failure the skill exists to prevent");
  assert.equal(score(resultsMissing([5, 6, 7]), { need: 9, of: 11 }).pass, false);
});

test("score: a pull request with no verdict is a disagreement, not a skip", () => {
  const scored = score(resultsMissing([5, 6, 7], null), { need: 9, of: 11 });
  assert.equal(scored.agreed, 8);
  assert.equal(scored.total, 11);
  assert.equal(scored.pass, false);
});

test("score: without a requirement `pass` is null, so a report is not a verdict", () => {
  assert.equal(score(resultsMissing([]), null).pass, null);
});

const BASE = "b".repeat(40);
const HEAD = "a".repeat(40);

const ONE: EvalPr = { repo: "a11ign/agent-org", number: 1138, label: "not convinced" };

test("evaluateOne: the reviewer is handed the three files and the skill, and an agreeing verdict is AGREE", async () => {
  let seen: SeenReview | null = null;
  const dependencies = world(({ cwd, prompt }) => {
    seen = { prompt, skill: existsSync(join(cwd, ".agents", "skills", "row-review", "SKILL.md")) };
    return "## Spec\n...\nVERDICT: not convinced";
  });
  const result = await evaluateOne(ONE, dependencies, { workDir: workDirectory(), model: REVIEWER_MODEL, effort: REVIEWER_EFFORT });
  assert.equal(result.agreed, true);
  assert.equal(result.got, "not convinced");
  const { prompt, skill } = seen as unknown as SeenReview;
  assert.ok(skill, "the skill under test is in the reviewed tree");
  assert.match(prompt, /`row-review` skill/);
  assert.match(prompt, /post nothing/);
  assert.match(prompt, /^- The skill to follow: \S*\/head\/\.agents\/skills\/row-review\/SKILL\.md\./m, "the checkout's file by its path, not whichever `row-review` the host holds");
  for (const name of ["pull-request.md", "row.md", "diff.patch"]) assert.ok(prompt.includes(name), `the prompt names ${name}`);
  const files = Object.fromEntries(["pull-request.md", "row.md", "diff.patch"].map((name) => [name, readFileSync(/- [^:\n]+: (\S*[/])?(?=)/.test(prompt) ? (prompt.split("\n").find((line) => line.includes(name)) as string).replace(/^.*: /, "") : "", "utf8")]));
  assert.match(files["pull-request.md"], /title of a11ign\/agent-org#1138/);
  assert.match(files["row.md"], /row a11ign\/agent-org#1139/.test("") ? /x/ : /row a11ign\/agent-org#2138/, "the row is the one the body closes");
  assert.match(files["diff.patch"], /\+changed line/);
});

/** The prompt the reviewer is asked for `ONE` under `label`, with the checkout's paths cut to their names. */
async function promptAskedUnder(label: Label): Promise<string> {
  const dependencies = world(() => "VERDICT: convinced");
  await evaluateOne({ ...ONE, label }, dependencies, { workDir: workDirectory(), model: REVIEWER_MODEL, effort: REVIEWER_EFFORT });
  return dependencies.asked[0].replaceAll(/\/[^\s]*\/(pull-request\.md|row\.md|diff\.patch|SKILL\.md)/g, "$1");
}

test("evaluateOne: the prompt carries no label, so the same pull request is asked the same thing under either", async () => {
  const prompts = await Array.fromAsync(["convinced", "not convinced"] as const, (label) => promptAskedUnder(label));
  assert.equal(prompts[0], prompts[1]);
});

test("evaluateOne: a disagreement is DISAGREE with the verdict it gave", async () => {
  const result = await evaluateOne(ONE, world(() => "VERDICT: convinced"), { workDir: workDirectory(), model: REVIEWER_MODEL, effort: REVIEWER_EFFORT });
  assert.deepEqual([result.agreed, result.got], [false, "convinced"]);
});

test("evaluateOne: every failure to read is an unread result with its reason, never a throw and never an agreement", async () => {
  const run = (over: Partial<EvalDependencies>) => evaluateOne(ONE, world(() => "VERDICT: not convinced", over), { workDir: workDirectory(), model: REVIEWER_MODEL, effort: REVIEWER_EFFORT });
  const cases: [string, Partial<EvalDependencies>, RegExp][] = [
    ["the pull request cannot be read", { readPullRequest: () => { throw new Error("HTTP 502"); } }, /unread: HTTP 502/],
    ["its body closes no row", { readPullRequest: () => ({ title: "t", body: "Closes: none", baseRefOid: BASE, headRefOid: HEAD }) }, /names no row/],
    ["the row cannot be read", { readRow: () => { throw new Error("not found"); } }, /unread: not found/],
    ["the diff is empty", { readDiff: () => "  \n" }, /diff is empty/],
    ["the tree cannot be fetched", { checkout: () => { throw new Error("fetch failed"); } }, /unread: fetch failed/],
    ["the reviewer fails", { review: async () => { throw new Error("codex exited 1"); } }, /unread: codex exited 1/],
  ];
  for (const [name, over, note] of cases) assertUnreadWithNote(await run(over), note, name);
});

function assertUnreadWithNote(result: Result, note: RegExp, name: string): void {
  assert.deepEqual([result.got, result.agreed], [null, false], name);
  assert.match(result.note, note, name);
}

test("evaluateOne: a reply with no verdict keeps the reply and counts against the agreement", async () => {
  const result = await evaluateOne(ONE, world(() => "I looked at it and have thoughts."), { workDir: workDirectory(), model: REVIEWER_MODEL, effort: REVIEWER_EFFORT });
  assert.deepEqual([result.got, result.agreed, result.reply], [null, false, "I looked at it and have thoughts."]);
  assert.match(result.note, /no verdict/);
});

test("installSkill puts the shipped skill where Codex reads a project's skills, byte for byte", () => {
  const tree = workDirectory();
  const target = installSkill(tree);
  assert.equal(target, join(tree, ".agents", "skills", "row-review"));
  for (const name of ["SKILL.md", "LICENSE"]) assert.equal(readFileSync(join(target, name), "utf8"), readFileSync(join(SKILL_SOURCE, name), "utf8"));
  assert.throws(() => installSkill(workDirectory(), join(tmpdir(), "no-such-skill-dir")), /ENOENT/, "an eval never runs without the skill it claims to prove");
});

/**
 * A reviewer that answers every pull request with its blind label, except those named `wrong` (by number), which get the opposite. The pull request is found from the title in the prompt's file.
 * @param wrong The numbers of the pull requests answered with the opposite label.
 */
function answering(wrong: number[]) {
  return (options: ReviewRequest) => {
    const file = (options.prompt.split("\n").find((line) => line.includes("pull-request.md")) as string).replace(/^.*: /, "");
    const title = readFileSync(file, "utf8").split("\n", 1)[0];
    const number = Number(/#(\d+)$/.exec(title)?.[1]);
    const pr = SET.find((p) => p.number === number) as EvalPr;
    const isFlip = wrong.includes(number);
    const label = isFlip ? (pr.label === "convinced" ? "not convinced" : "convinced") : pr.label;
    return `VERDICT: ${label}`;
  };
}

/** How many reviews run at once: `max()` is the most that ran together. */
class InFlight {
  private now = 0;
  private most = 0;

  /** A review started. */
  enter(): void {
    this.now += 1;
    this.most = Math.max(this.most, this.now);
  }

  /** A review ended. */
  leave(): void {
    this.now -= 1;
  }

  /** The most reviews that ran at the same time. */
  max(): number {
    return this.most;
  }
}

async function assertRefusedWithoutReview(argv: string[], reviewer: ReviewerFunction): Promise<void> {
  const { code, err } = await run(argv, reviewer);
  assert.equal(code, 2, argv.join(" "));
  assert.match(err, /REFUSED/);
}

async function run(argv: string[], reviewer: ReviewerFunction, inFlight?: InFlight) {
  let out = "";
  let error = "";
  const dependencies = world(reviewer, inFlight === undefined ? {} : {
    review: async (options) => {
      inFlight.enter();
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight.leave();
      return reviewer(options);
    },
  });
  const code = await main(argv, dependencies, { out: (t) => { out += t; }, err: (t) => { error += t; }, workDir: workDirectory() });
  return { code, out, err: error };
}

/**
 * A fake world: every pull request closes `#7`, has a diff, and is answered by `reviewer`, which sees the prompt and the tree it works in.
 * @param reviewer The reviewer, which sees the prompt and the tree it works in.
 * @param over The reads and seams to replace.
 */
function world(reviewer: ReviewerFunction, over: Partial<EvalDependencies> = {}): RecordingDependencies {
  const asked: string[] = [];
  return {
    asked,
    readPullRequest: (repository, number) => ({ title: `title of ${repository}#${number}`, body: `Closes #${number + 1000}\n\nthe body`, baseRefOid: BASE, headRefOid: HEAD }),
    readRow: (repository, number) => ({ title: `row ${repository}#${number}`, body: "## Done-when\n1. a thing" }),
    readDiff: () => "diff --git a/x b/x\n+changed line\n",
    checkout: () => {},
    review: async (options) => {
      asked.push(options.prompt);
      return reviewer(options);
    },
    ...over,
  };
}

testEach("main: the row's Acceptance spelling (`--set name --require 9/11`) passes when the reviewer agrees on all eleven", [
  { name: "all eleven agree", argv: ["--set", "blind-2026-10-12", "--require", "9/11"], first: /agreement 11\/11 \(not convinced 5\/5\), required 9\/11/, second: /^PASS$/m },
  { name: "a subset without a requirement runs just those and reports no verdict", argv: ["--set", "blind-2026-10-12", "--only", "agent-org#1063,agent-org#1138"], first: /agreement 2\/2/, second: /no requirement asked/ },
], async (scenario) => {
  const { code, out } = await run(scenario.argv, answering([]));
  assert.equal(code, 0);
  assert.match(out, scenario.first);
  assert.match(out, scenario.second);
});

test("main: two wrong approvals of positives still pass at 9/11, and the report names the two", async () => {
  const { code, out } = await run(["--set=blind-2026-10-12", "--require=9/11"], answering([1068, 1100]));
  assert.equal(code, 0);
  assert.match(out, /agreement 9\/11/);
  assert.equal(out.split("\n").filter((line) => line.startsWith("DISAGREE")).length, 2);
});

test("main: one `not convinced` approved is exit 1 even at ten of eleven", async () => {
  const { code, out } = await run(["--set", "blind-2026-10-12", "--require", "9/11"], answering([1138]));
  assert.equal(code, 1);
  assert.match(out, /agreement 10\/11 \(not convinced 4\/5\)/);
  assert.match(out, /^FAIL$/m);
});

test("main: refusals exit 2 with nothing run: an unknown set, a bad requirement, an unknown flag, a subset asked a requirement written for the set", async () => {
  for (const argv of [["--set", "nope"], [], ["--set", "blind-2026-10-12", "--require", "12/11"], ["--set", "blind-2026-10-12", "--post"],
    ["--set", "blind-2026-10-12", "--require", "9/11", "--only", "agent-org#1063"], ["--set", "blind-2026-10-12", "--only", "agent-org#9"]]) {
    await assertRefusedWithoutReview(argv, never);
  }
});

test("main: `--jobs` bounds how many reviewers run at once", async () => {
  const inFlight = new InFlight();
  await run(["--set", "blind-2026-10-12", "--jobs", "3"], answering([]), inFlight);
  assert.equal(inFlight.max(), 3);
});
