import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { BASE, DECLARED_GAP, HEAD, live, never, ONE, workDirectory, world } from "./eval-world.test.support.ts";
import type { SeenReview } from "./eval-world.test.support.types.ts";
import { evaluateOne } from "./evaluate.ts";
import type { EvalDependencies, Result } from "./evaluate.types.ts";
import type { ReviewerWordsRequest } from "./prompt.types.ts";
import type { Label } from "./reply-verdict.types.ts";
import { REVIEWER_EFFORT, REVIEWER_MODEL } from "./reviewer.ts";
import { SETS } from "./sets.ts";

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
