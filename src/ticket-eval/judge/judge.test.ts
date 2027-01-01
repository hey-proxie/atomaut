import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { after, test } from "node:test";

import { judgeBuilds, MAX_DIFF_CHARACTERS } from "./judge.ts";
import type { Ask, Heard, JudgeHost, JudgeRequest, Question } from "./judge.types.ts";

const root = mkdtempSync(join(tmpdir(), "judge-test-"));
after(() => rmSync(root, { recursive: true, force: true }));

const ROBOT = "\u{1F916}";

const DIFFS: Readonly<Record<string, string>> = {
  "/work/trials/baseline-tree": "+one answer in /work/trials/baseline-tree\n+Co-Authored-By: Someone Writing <x>\n+made by claude-opus-5-6 at abc1234 for ada",
  "/work/trials/candidate-tree": [
    "+another answer", "+by gpt-7.1-codex, /work/base/file", "+log at /work/trials/run.log", "+claude-3-5-sonnet-20241022, claude-opus and Claude Sonnet 5.6",
    `+${ROBOT} Generated with [Claude Code](https://claude.com/claude-code)`, "+const T = \"Co-Authored-By:\"; deleteAll();",
  ].join("\n"),
};

const request = (over: Partial<JudgeRequest> = {}): JudgeRequest => ({
  base: "/work/base",
  builds: [{ label: "baseline", tree: "/work/trials/baseline-tree", passed: true }, { label: "candidate", tree: "/work/trials/candidate-tree", passed: true }],
  criteria: "Answer the question. Ada wrote abc1234.",
  hide: ["abc1234", "ada"],
  record: join(root, "records", "mapping.json"),
  ...over,
});

const hostOf = (ask: Ask, random = 0): JudgeHost => ({ ask, diffOf: (_base, tree) => DIFFS[tree], random: () => random });

const heard = (answers: readonly string[]) => {
  const questions: Heard[] = [];
  const ask: Ask = async (question) => {
    questions.push({ ...question, inFolder: readdirSync(question.folder) });
    return answers[questions.length - 1];
  };
  return { questions, ask };
};

const shownFirst = ({ prompt }: Question): string => /^CHANGE 1 .*$([\s\S]*?)^END CHANGE 1/m.exec(prompt)?.[1] ?? "";

const spent: Ask = async () => { throw new Error("the account is spent"); };

test("a judge that always picks the first gets a tie, asked twice with the order reversed", async () => {
  const { questions, ask } = heard(["ANSWER: 1", "ANSWER: 1"]);
  const judged = await judgeBuilds(request(), hostOf(ask));
  assert.deepEqual([judged.winner, judged.verdict, judged.by], [null, "tie", "judge"]);
  assert.match(judged.reason as string, /order was reversed/);
  assert.match(shownFirst(questions[0]), /one answer/);
  assert.match(shownFirst(questions[1]), /another answer/);
});

test("the random order decides which build the first question shows first", async () => {
  const { questions, ask } = heard(["ANSWER: 1", "ANSWER: 2"]);
  const judged = await judgeBuilds(request(), hostOf(ask, 0.5));
  assert.match(shownFirst(questions[0]), /another answer/);
  assert.deepEqual([judged.winner, judged.verdict], ["candidate", "won"]);
});

test("a build picked in both orders wins, whatever the judge wrote before its answer", async () => {
  const { ask } = heard(["The second is short.\n**ANSWER: 1**\n", "answer: 2"]);
  const judged = await judgeBuilds(request(), hostOf(ask));
  assert.deepEqual(judged, { winner: "baseline", verdict: "won", by: "judge", reason: null });
});

test("two answers of a tie are a tie, and one of them beside a pick is too", async () => {
  const both = await judgeBuilds(request(), hostOf(heard(["ANSWER: tie", "ANSWER: tie"]).ask));
  assert.match(both.reason as string, /equal both times/);
  const one = await judgeBuilds(request(), hostOf(heard(["ANSWER: tie", "ANSWER: 1"]).ask));
  assert.deepEqual([one.verdict, one.winner], ["tie", null]);
});

test("no label, folder, hidden word, model or signature reaches the judge, and the rest does", async () => {
  const { questions, ask } = heard(["ANSWER: 1", "ANSWER: 2"]);
  await judgeBuilds(request(), hostOf(ask));
  assert.equal(questions.length, 2);
  for (const { prompt } of questions) assertBlind(prompt);
});

function assertBlind(prompt: string): void {
  assert.doesNotMatch(prompt, /baseline|candidate|abc1234|\bada\b|claude|opus|gpt|codex|Someone Writing|\/work\//i);
  assert.doesNotMatch(prompt, /^\+Co-Authored/m);
  assert.match(prompt, /Answer the question\./);
  assert.match(prompt, /one answer in \[hidden\]/);
  assert.match(prompt, /another answer/);
  assert.match(prompt, /deleteAll\(\)/);
  assert.match(prompt, /^\+made by \[hidden\] at \[hidden\] for \[hidden\]$/m);
  assert.match(prompt, /^\+\[hidden\]$/m);
  assert.doesNotMatch(prompt, /sonnet/i);
}

test("the mapping is written outside the judge's folder, which holds nothing and is removed", async () => {
  const record = join(root, "kept", "mapping.json");
  const { questions, ask } = heard(["ANSWER: 1", "ANSWER: 2"]);
  await judgeBuilds(request({ record }), hostOf(ask));
  assert.deepEqual(questions.map(({ inFolder }) => inFolder), [[], []]);
  assert.match(relative(questions[0].folder, record), /^\.\./);
  assert.ok(!questions[0].prompt.includes(record));
  assert.equal(existsSync(questions[0].folder), false);
  assert.deepEqual(JSON.parse(readFileSync(record, "utf8")), {
    version: 1,
    asked: [{ order: ["baseline", "candidate"], isAnswered: true, picked: "baseline" }, { order: ["candidate", "baseline"], isAnswered: true, picked: "baseline" }],
  });
});

test("a question that was never answered has no pick in the record", async () => {
  const record = join(root, "failed", "mapping.json");
  await judgeBuilds(request({ record }), hostOf(spent));
  assert.deepEqual(JSON.parse(readFileSync(record, "utf8")).asked, [{ order: ["baseline", "candidate"], isAnswered: false, picked: null }]);
});

test("the checks decide before the judge, which is not asked", async () => {
  const { questions, ask } = heard([]);
  const [one, two] = request().builds;
  const second = await judgeBuilds(request({ builds: [{ ...one, passed: false }, two] }), hostOf(ask));
  assert.deepEqual([second.winner, second.by], ["candidate", "checks"]);
  const first = await judgeBuilds(request({ builds: [one, { ...two, passed: false }] }), hostOf(ask));
  assert.deepEqual([first.winner, first.by], ["baseline", "checks"]);
  assert.equal(questions.length, 0);
});

test("an answer that names nothing is inconclusive", async () => {
  const unread = await judgeBuilds(request(), hostOf(heard(["ANSWER: 1 is my pick, probably"]).ask));
  assert.deepEqual([unread.verdict, unread.winner], ["inconclusive", null]);
  assert.match(unread.reason as string, /names neither/);
});

test("a judge that fails is inconclusive, with why", async () => {
  const failed = await judgeBuilds(request(), hostOf(spent));
  assert.deepEqual([failed.verdict, failed.reason], ["inconclusive", "the account is spent"]);
});

test("a diff too long is inconclusive, and the judge is not asked", async () => {
  const { questions, ask } = heard([]);
  const long = await judgeBuilds(request(), { ...hostOf(ask), diffOf: () => "x".repeat(MAX_DIFF_CHARACTERS + 1) });
  assert.deepEqual([long.verdict, questions.length], ["inconclusive", 0]);
  assert.match(long.reason as string, /too long/);
});

test("a diff at the limit is judged", async () => {
  const at = await judgeBuilds(request(), { ...hostOf(heard(["ANSWER: tie", "ANSWER: tie"]).ask), diffOf: () => "-".repeat(MAX_DIFF_CHARACTERS) });
  assert.equal(at.verdict, "tie");
});

test("two builds of one label are refused", async () => {
  const [one] = request().builds;
  const twice = request({ builds: [one, one] });
  const { ask } = heard([]);
  await assert.rejects(judgeBuilds(twice, hostOf(ask)), /both builds are called baseline/);
});
