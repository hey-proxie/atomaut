import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import { MAX_DIFF_CHARACTERS } from "../../../ticket-eval/judge/judge.ts";
import { runCompetition } from "../competition.ts";
import type { Finding, ReviewAsk } from "../competition.types.ts";
import { built, play, stageOf, World } from "../fakes.ts";
import type { OrdersKept } from "../stage.test.support.types.ts";
import { claimedIn, findingsPrompt } from "./findings.ts";
import { reviewBy } from "./review.ts";
import type { Answers, Claiming, ReviewHost, Said } from "./review.types.ts";

const GOOD = [built("a", 40), built("b", 60)] as const;
const PROMPTS_PER_REVIEWER = 3;

/**
 * A reviewer whose three programs answer as told, with every prompt it was given. Its changes are told apart by the word each diff holds.
 * @param answers what each program prints, null for one that gives no answer
 * @param answers.findings the findings question
 * @param answers.first the first preference
 * @param answers.second the preference in the other order
 * @param more what the host has instead
 */
function reviewer({ findings = '{"findings":[]}', first = "ANSWER: tie", second = first }: Answers, more: Partial<ReviewHost> = {}) {
  const prompts: string[] = [];
  const shares: number[] = [];
  const folder = temporaryDirectory("atomaut-test-competition-review-");
  const answers = [findings, first, second];
  const host: ReviewHost = {
    task: "Add the sum of no numbers. Written by opus in /work/x.",
    diffOf: (candidate) => `+the change ${candidate === "a" ? "alpha" : "beta"} in /work/x by claude-opus-5-6\n`,
    checksOf: () => ({ check: true }),
    runs: () => Promise.resolve("failed"),
    ask: (prompt, maxUsd) => {
      shares.push(maxUsd);
      prompts.push(prompt);
      return Promise.resolve({ said: answers[prompts.length - 1], usd: 0.01, tokens: 10 });
    },
    hide: ["opus", "/work/x", folder],
    random: () => 0,
    folder,
    ...more,
  };
  return { host, prompts, shares, folder };
}

const asked = (more: Partial<ReviewAsk> = {}): ReviewAsk => ({ round: 1, reviewer: 1, candidates: ["a", "b"], earlier: [], shareUsd: 0.25, signal: new AbortController().signal, ...more });

test("HEY-641: no model, folder or label reaches a reviewer, and which change was which is kept where none reads it", async () => {
  const { host, prompts, folder } = reviewer({ first: "ANSWER: 1", second: "ANSWER: 2" });
  const { answer, usd, tokens } = await reviewBy(host, asked());
  assert.equal(prompts.length, PROMPTS_PER_REVIEWER);
  for (const prompt of prompts) {
    assert.doesNotMatch(prompt, /opus|claude|\/work\/x|build-[ab]|builds\/[ab]|candidate [ab]\b/i);
    assert.ok(!prompt.includes(folder));
  }
  assert.deepEqual([answer.picked, answer.blocks, usd, tokens], ["a", [], 0.03, 30]);
  const kept = (name: string) => JSON.parse(readFileSync(join(folder, name), "utf8"));
  const { asked: orders } = kept("review-1-1.json") as OrdersKept;
  assert.deepEqual(orders.map(({ order }) => order), [["a", "b"], ["b", "a"]]);
  const { order } = kept("review-1-1-findings.json");
  assert.deepEqual(order, ["a", "b"]);
});

test("HEY-641: the order of the changes is drawn for each reviewer, and a finding is of the candidate shown by that number", async () => {
  const claim = '{"findings":[{"change":1,"summary":"wrong","evidence":{"kind":"command","command":"false"}}]}';
  const runs: ReviewHost["runs"] = (candidate) => Promise.resolve(candidate === null ? "passed" : "failed");
  const one = reviewer({ findings: claim }, { runs, random: () => 0 });
  const other = reviewer({ findings: claim }, { runs, random: () => 0.9 });
  const used = await Promise.all([one, other].map(({ host }) => reviewBy(host, asked())));
  assert.deepEqual(used.map(({ answer }) => answer.blocks), [["a"], ["b"]]);
  assert.ok(one.prompts[0].indexOf("alpha") < one.prompts[0].indexOf("beta"));
  assert.ok(other.prompts[0].indexOf("beta") < other.prompts[0].indexOf("alpha"));
});

test("HEY-641: each of a reviewer's three programs is given a third of its share, and a cost unknown once stays unknown", async () => {
  const { host, shares } = reviewer({});
  await reviewBy(host, asked());
  assert.deepEqual(shares, [0.0833, 0.0833, 0.0833]);
  const unsure = reviewer({});
  const costs: Said[] = [{ said: "{}", usd: null, tokens: 1 }, { said: "ANSWER: tie", usd: 1, tokens: null }, { said: "ANSWER: tie", usd: 1, tokens: 1 }];
  const used = await reviewBy({ ...unsure.host, ask: () => Promise.resolve(costs.shift() as Said) }, asked());
  assert.deepEqual([used.usd, used.tokens, used.answer.picked], [null, null, "tie"]);
});

test("HEY-641: a reviewer that gives no answer, or a change too long to be read whole, picks nothing", async () => {
  const silent = reviewer({ findings: null });
  const nothing = await reviewBy(silent.host, asked());
  assert.deepEqual([nothing.answer, silent.prompts.length], [{ picked: null, blocks: [] }, 1]);
  const long = reviewer({}, { diffOf: () => "+".repeat(MAX_DIFF_CHARACTERS + 1) });
  const unread = await reviewBy(long.host, asked());
  assert.deepEqual([unread.answer, long.prompts.length, existsSync(join(long.folder, "review-1-1.json"))], [{ picked: null, blocks: [] }, 0, false]);
  const lost = [reviewer({ first: null }), reviewer({ second: null })];
  const used = await Promise.all(lost.map(({ host }) => reviewBy(host, asked())));
  assert.deepEqual(used.map(({ answer }) => answer.picked), [null, null]);
});

test("HEY-641: from the second round a reviewer is shown the earlier findings by nobody's name, and may confirm a contract", async () => {
  const earlier: Finding[] = [
    { candidate: "b", summary: "Opus says it breaks the sum", evidence: "contract", shown: "both quotes are there word for word", isProven: false, quote: "sum of no numbers" },
    { candidate: "a", summary: "a comment", evidence: "none", shown: "no evidence was given", isProven: false },
  ];
  const { host, prompts } = reviewer({ findings: '{"findings":[],"confirms":["F1","F2","F9"]}' });
  const { answer } = await reviewBy(host, asked({ round: 2, earlier }));
  assert.match(prompts[0], /F1, change 2: \[hidden\] says it breaks the sum \(evidence: both quotes are there word for word; words of the task: "sum of no numbers"\)\nF2, change 1: a comment/);
  assert.deepEqual(answer.findings, [earlier[0]]);
});

test("HEY-641: a findings answer is read from around the reviewer's words, and an entry that names no change or says nothing is left out", () => {
  const said = 'Here {is} my answer:\n```json\n{"findings":[{"change":2,"summary":"x","evidence":{"kind":"check","check":"check"}},{"change":3,"summary":"y"},{"change":1,"summary":" "},null,{"change":"1","summary":"z","evidence":{"kind":"command"}}],"confirms":["F1",2]}\n```';
  assert.deepEqual(claimedIn(said, ["b", "a"]), {
    claims: [{ candidate: "a", summary: "x", evidence: { kind: "check", check: "check" } }, { candidate: "b", summary: "z", evidence: null }],
    confirms: ["F1"],
  });
  assert.deepEqual([claimedIn("no object", ["a", "b"]), claimedIn('{"findings":1}', ["a", "b"])], [{ claims: [], confirms: [] }, { claims: [], confirms: [] }]);
  const first = findingsPrompt({ task: "t", diffs: ["one", "two"], order: ["a", "b"], earlier: [] });
  assert.doesNotMatch(first, /EARLIER FINDINGS/);
  assert.match(first, /CHANGE 1 (\S+)\none\nEND CHANGE 1 \1/);
});

/** What two reviewers answer in each round when the first always picks a and the second b, each reporting what `claims` gives it. */
const split = (claims: Claiming) => (round: number, by: number) => ({ picked: by === 1 ? ("a" as const) : ("b" as const), blocks: [], findings: claims(round, by) });

const broken = (candidate: "a" | "b"): Finding => ({ candidate, summary: "x", evidence: "contract", shown: "both quotes are there word for word", isProven: false, quote: "the words" });

async function played(reviews: ReturnType<typeof split>) {
  return play({ name: "x", shows: "x", builds: GOOD, reviews }, temporaryDirectory("atomaut-test-competition-split-"));
}

test("HEY-641: a split is asked again and then ends for a person, unless a contract is reported by more than half by then", async () => {
  const even = await played(split(() => []));
  assert.deepEqual([even.result.kind, even.programs.length], ["person", 6]);
  const once = await played(split((_, by) => (by === 1 ? [broken("b")] : [])));
  assert.deepEqual([once.result.kind, once.programs.length], ["person", 6]);
  const confirmed = await played(split((round, by) => (round === by ? [broken("b")] : [])));
  assert.deepEqual([confirmed.result.kind, confirmed.result.kind === "winner" && confirmed.result.candidate, confirmed.programs.length], ["winner", "a", 6]);
  const atOnce = await played(split(() => [broken("a")]));
  assert.deepEqual([atOnce.result.kind === "winner" && atOnce.result.candidate, atOnce.programs.length], ["b", 4]);
});

test("HEY-641: each round is given the findings of the rounds before it, and no finding of its own", async () => {
  const seen: [number, number][] = [];
  const stage = stageOf({ name: "x", shows: "x", builds: GOOD }, new World(), join(temporaryDirectory("atomaut-test-competition-earlier-"), "record.json"));
  const reviews = split(() => [{ ...broken("a"), quote: undefined }]);
  await runCompetition({ ...stage, review: (ask) => {
    seen.push([ask.round, ask.earlier.length]);
    return Promise.resolve({ answer: reviews(ask.round, ask.reviewer), usd: 0, tokens: 0 });
  } });
  assert.deepEqual(seen, [[1, 0], [1, 0], [2, 2], [2, 2]]);
  writeFileSync(stage.recordPath, readFileSync(stage.recordPath, "utf8").replace('"isProven": false', '"isProven": 1'));
  const refused = await runCompetition(stage);
  assert.match(refused.reason, /finding 1: isProven must be true or false/);
});

const FULL_WIDTH_AT = "\u{FF20}";
const findingOfCommand = (command: string) => ({ change: 1, summary: "x", evidence: { kind: "command", command } });

test("HEY-641: a command that cannot be started is a comment, an at sign is given back, and only the first ten findings are checked", () => {
  const commands = ["a\0b", "a".repeat(10_001), `pnpm --filter ${FULL_WIDTH_AT}org/pkg test`, ...Array.from({ length: 12 }, () => "true")];
  const { claims } = claimedIn(JSON.stringify({ findings: commands.map((command) => findingOfCommand(command)) }), ["a", "b"]);
  assert.equal(claims.length, 10);
  assert.deepEqual(claims.slice(0, 3).map(({ evidence }) => evidence), [null, null, { kind: "command", command: "pnpm --filter @org/pkg test" }]);
});

/** The evidence read from a finding that gives `evidence`. */
const read = (evidence: object) => claimedIn(JSON.stringify({ findings: [{ change: 1, summary: "x", evidence }] }), ["a", "b"]).claims[0].evidence;

test("HEY-641: a finding's evidence is read by the kind it says, and a command may be as long as an argument", () => {
  const quotes = { ticketQuote: "t", diffQuote: "d" };
  assert.deepEqual(read({ kind: "check", check: "c", command: "x" }), { kind: "check", check: "c" });
  assert.deepEqual(read({ kind: "contract", check: "c", ...quotes }), { kind: "contract", ...quotes });
  assert.deepEqual(read({ kind: "command", command: "a".repeat(10_000) }), { kind: "command", command: "a".repeat(10_000) });
});

test("HEY-641: each preference is asked with both changes", async () => {
  const { host, prompts } = reviewer({});
  await reviewBy(host, asked());
  assert.deepEqual(prompts.slice(1).map((prompt) => [prompt.includes("alpha"), prompt.includes("beta")]), [[true, true], [true, true]]);
});

test("HEY-641: a reviewer asked again after a lost stage is shown no finding of its own round", async () => {
  const seen: number[] = [];
  const stage = stageOf({ name: "x", shows: "x", builds: GOOD }, new World(), join(temporaryDirectory("atomaut-test-competition-resumed-"), "record.json"));
  const reviews = split(() => [{ ...broken("a"), quote: undefined }]);
  const review: typeof stage.review = (ask) => {
    seen.push(ask.earlier.length);
    if (seen.length === 4) return Promise.reject(new Error("the stage is lost"));
    return Promise.resolve({ answer: reviews(ask.round, ask.reviewer), usd: 0, tokens: 0 });
  };
  await assert.rejects(runCompetition({ ...stage, review }), /the stage is lost/);
  await runCompetition({ ...stage, review });
  assert.deepEqual(seen, [0, 0, 2, 2, 2]);
});
