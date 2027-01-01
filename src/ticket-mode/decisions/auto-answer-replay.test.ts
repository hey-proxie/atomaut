import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { SCHEMA } from "../config-schema/config-schema.ts";
import { IS_AUTO_ANSWER_ON_BY_DEFAULT, IS_AUTO_ANSWER_REVIEWS_ON_BY_DEFAULT } from "../settings/setting-defaults.ts";
import { parseTicketSettings } from "../settings/settings-parse.ts";
import { AGREEMENT_BAR, isAtBar, judgementOf, judgePrompt, kindScoresOf, MIN_ANSWERED, publicResultOf, replay, replayCase, scoreOf, verdictOf } from "./auto-answer-replay.ts";
import type { CaseResult, Judge, PublicResult, ReplayLimits, ReviewCase, RunCase } from "./auto-answer-replay.types.ts";

const sources = [{ label: "the parent ticket A11-429", url: "https://linear.app/x/A11-429", text: "**Repository:** agent-org" }];
const asked = (over: Partial<RunCase> = {}): RunCase => ({ kind: "run", ticket: "A11-2", askedAt: "2026-11-01T00:00:00Z", question: "Which repository?", escalation: "", personAnswer: "agent-org", sources, ...over });
const sure = (answer: string, confidence = 0.95) => async () => JSON.stringify({ answer, confidence, sources: ["the parent ticket A11-429"], never: null });
const agreeing: Judge = async (_q, person, auto) => ({ agrees: person === auto, why: "compared" });
const dependencies = (answer: string, confidence?: number) => ({ ask: sure(answer, confidence), model: "haiku", judge: agreeing, threshold: 0.9 });

/** An answerer that fails when it is asked. */
const failing = async (): Promise<string> => { throw new Error("claude exited 1\nmore"); };

/** `answered` answered results, `agreed` of them agreeing. */
const answeredResults = (answered: number, agreed: number): CaseResult[] => Array.from({ length: answered }, (_, at) => ({ ticket: `A11-${at}`, askedAt: "", kind: "run", result: "answered", answer: "a", confidence: 0.95, agrees: at < agreed, why: "" }));

/**
 * The verdict of a replay of `answered` answered results, `agreed` of them agreeing.
 * @param answered how many were answered
 * @param agreed how many of those agreed
 */
const verdictFor = (answered: number, agreed: number): string => verdictOf(scoreOf(answeredResults(answered, agreed)));

test("A11-438: a replayed question goes through the live gate, prompt and threshold, and an answer is judged against the person's", async () => {
  assert.deepEqual(await replayCase(asked(), dependencies("agent-org")), { ticket: "A11-2", askedAt: "2026-11-01T00:00:00Z", kind: "run", result: "answered", answer: "agent-org", confidence: 0.95, agrees: true, why: "compared" });
  const other = await replayCase(asked(), dependencies("control"));
  assert.equal(other.result === "answered" && other.agrees, false, "a different answer does not agree");
  const low = await replayCase(asked(), dependencies("agent-org", 0.5));
  assert.equal(low.result, "parked", "under the threshold it is parked for a person, as on a live run");
  for (const item of ["outward", "access", "discard", "frozen", "legal", "reserved", "contradicts"]) {
    const decided = await replayCase(asked({ escalation: item }), dependencies("agent-org"));
    assert.equal(decided.result, "not-tried", item);
  }
  const barred = await replayCase(asked({ question: "Publish the package now?" }), dependencies("agent-org"));
  assert.equal(barred.result, "not-tried", "the never list bars it, as on a live run");
  const decision = "Keep the queue's order as it is today";
  const quoting = asked({ question: `May I change this: ${decision}?`, sources: [...sources, { label: "the ticket A11-2", text: `## Decisions (Ann, 2026-11-01)\n\n* **Decision:** ${decision}` }] });
  const quoted = await replayCase(quoting, dependencies("agent-org"));
  assert.equal(quoted.result, "not-tried", "a quote of the case's own ticket's decision");
  const whole = asked({ question: quoting.question, description: quoting.sources.at(-1)?.text });
  const read = await replayCase(whole, dependencies("agent-org"));
  assert.equal(read.result, "not-tried", "read from the whole description, which the source may cut");
});

test("HEY-52: a past question whose escalation item was not stored is never put to the model, and one that named none is", async () => {
  const unknown = await replayCase(asked({ escalation: undefined }), dependencies("agent-org"));
  assert.equal(unknown.result === "not-tried" && unknown.why, "the escalation item it named was not stored, so it cannot be told from one a person answers");
  const topic = await replayCase(asked({ escalation: undefined, question: "Publish the package now?" }), dependencies("agent-org"));
  assert.equal(topic.result === "not-tried" && topic.why, "the question is about publishing, releasing or announcing, which a person answers", "a topic it is barred for is still named");
  const none = await replayCase(asked({ escalation: "" }), dependencies("agent-org"));
  assert.equal(none.result, "answered");
});

test("A11-438: an answerer that fails parks the question, and a judge that fails counts the answer as not agreeing", async () => {
  assert.deepEqual(await replayCase(asked(), { ...dependencies("x"), ask: failing }), { ticket: "A11-2", askedAt: "2026-11-01T00:00:00Z", kind: "run", result: "parked", why: "the answerer could not be asked (claude exited 1)" });
  const judged = await replayCase(asked(), { ...dependencies("agent-org"), judge: async () => { throw new Error("no reply"); } });
  assert.equal(judged.result === "answered" && judged.agrees, false);
});

test("A11-438: the replay stops before a question once the token cap is spent", async () => {
  let asks = 0;
  const counting = async () => { asks += 1; return JSON.stringify({ answer: "agent-org", confidence: 0.95, sources: ["the parent ticket A11-429"], never: null }); };
  const results = await replay([asked(), asked(), asked()], { ...dependencies("x"), ask: counting }, { isSpent: () => asks >= 2 });
  assert.equal(results.length, 2);
});

test("A11-438: the bar is 95% agreement on at least 20 answered questions", () => {
  assert.equal(AGREEMENT_BAR, 0.95);
  assert.equal(MIN_ANSWERED, 20);
  assert.equal(isAtBar(20, 19), true, "19 of 20 is 95%");
  assert.equal(isAtBar(20, 18), false, "18 of 20 is 90%");
  assert.equal(isAtBar(19, 19), false, "100% of too few");
});

test("A11-438: the score counts the cases, the tried, the answered and the agreed, and the verdict says the agreement, the sample and by how much it misses", () => {
  const met = scoreOf(answeredResults(20, 19));
  assert.deepEqual(met, { cases: 20, tried: 20, answered: 20, agreed: 19, agreement: 0.95, meetsBar: true });
  assert.equal(verdictOf(met), "Agreement 95% (19 of 20), 20 answered of 20 tried, from 20 past questions. It meets the 95% bar on at least 20 answered, so the key is on by default.");
  const unanswered: CaseResult[] = [{ ticket: "A11-9", askedAt: "", kind: "run", result: "parked", why: "" }, { ticket: "A11-8", askedAt: "", kind: "run", result: "not-tried", why: "" }];
  const under = scoreOf([...answeredResults(20, 18), ...unanswered]);
  assert.deepEqual(under, { cases: 22, tried: 21, answered: 20, agreed: 18, agreement: 0.9, meetsBar: false });
  assert.equal(verdictOf(under), "Agreement 90% (18 of 20), 20 answered of 21 tried, from 22 past questions. The key stays off: 5 points under the 95% bar.");
  assert.equal(verdictFor(4, 3), "Agreement 75% (3 of 4), 4 answered of 4 tried, from 4 past questions. The key stays off: 20 points under the 95% bar, 16 answered short of the 20 the bar is read on.");
  assert.equal(verdictFor(38, 36), "Agreement 94.7% (36 of 38), 38 answered of 38 tried, from 38 past questions. The key stays off: 0.3 points under the 95% bar.", "never rounded up to the bar it misses");
  assert.equal(verdictFor(25, 24), "Agreement 96% (24 of 25), 25 answered of 25 tried, from 25 past questions. It meets the 95% bar on at least 20 answered, so the key is on by default.");
  assert.equal(verdictOf(scoreOf([])), "No agreement to read: the answerer answered none of 0 tried, from 0 past questions. The key stays off: the bar needs 20 answered at 95%.");
});

test("A11-438: the judge's prompt carries the question and both answers, and its reply is read only as the object it asks for", () => {
  const prompt = judgePrompt("Which repository?", "agent-org", "control");
  for (const part of ["<question>\nWhich repository?", "<person_answer>\nagent-org", "<automatic_answer>\ncontrol"]) assert.ok(prompt.includes(part), part);
  assert.deepEqual(judgementOf("```json\n{\"agrees\": true, \"why\": \"same\"}\n```"), { agrees: true, why: "same" });
  assert.equal(judgementOf("{\"agrees\": \"yes\", \"why\": \"same\"}"), null);
  assert.equal(judgementOf("no"), null);
});

test("A11-438: the checked-in result carries no question, answer or reason, only keys, what came of each, how sure and whether it agreed", () => {
  const results: CaseResult[] = [...answeredResults(1, 1), { ticket: "A11-9", askedAt: "t", kind: "review", result: "parked", why: "the answerer was 40% sure" }];
  const full = { ranAt: "r", sha: "s", model: "haiku", judgeModel: "sonnet", threshold: 0.9, capped: false, kinds: kindScoresOf(results), results };
  assert.deepEqual(publicResultOf(full).results, [{ ticket: "A11-0", askedAt: "", kind: "run", result: "answered", confidence: 0.95, agrees: true }, { ticket: "A11-9", askedAt: "t", kind: "review", result: "parked" }]);
  assert.deepEqual(kindScoresOf(publicResultOf(full).results), full.kinds, "each score reads the same from it");
});

const stored = JSON.parse(readFileSync(new URL("../../../evals/auto-answer/result.json", import.meta.url), "utf8")) as PublicResult;

test("HEY-52: each switch is on by default exactly when its own kind's replay meets the bar, and the stored scores are the ones the results give", () => {
  const scores = kindScoresOf(stored.results);
  for (const kind of ["run", "review"] as const) {
    assert.deepEqual(stored.kinds[kind].score, scores[kind].score, `the stored ${kind} score is its results' score`);
    assert.ok(stored.kinds[kind].verdict.startsWith(scores[kind].verdict), `the stored ${kind} verdict is its score's`);
  }
  const { run, review } = stored.kinds;
  assert.equal(IS_AUTO_ANSWER_ON_BY_DEFAULT, run.score.meetsBar);
  assert.equal(IS_AUTO_ANSWER_REVIEWS_ON_BY_DEFAULT, review.score.meetsBar);
  const parsed = parseTicketSettings({ clones: { "agent-org": "/repos/agent-org" } }, { home: "/home/me" }).autoAnswer;
  assert.deepEqual([parsed?.on, parsed?.reviews], [run.score.meetsBar, review.score.meetsBar], "a host file with neither key reads the defaults");
  const shown = ["tickets.autoAnswer", "tickets.autoAnswerReviews"].map((name) => SCHEMA.find(({ key }) => key === name)?.default);
  assert.deepEqual(shown, [String(run.score.meetsBar), String(review.score.meetsBar)], "the Settings page shows the same defaults");
});

const verdictSource = { label: "the reviewer's verdict", text: "needs a decision" };
const citingVerdict = (answer: string) => async () => JSON.stringify({ answer, confidence: 0.95, sources: ["the reviewer's verdict"], never: null });
const reviewDependencies = (answer: string) => ({ ...dependencies(answer), ask: citingVerdict(answer) });
const planDecision = "The parser reads only the first line of a file";
const reviewed = (over: Partial<ReviewCase> = {}): ReviewCase => ({
  kind: "review", ticket: "HEY-1", askedAt: "2026-12-01T00:00:00Z", url: "https://github.com/o/r/pull/1", personAnswer: "Accept the departure.", sources: [verdictSource, ...sources], description: "Do it.",
  planDecisions: `- ${planDecision}`,
  verdict: `needs a decision\n> "${planDecision}"\nReading 1 (hold the plan): read one line.\nReading 2 (accept the departure): read every line.\nI recommend Reading 2.`,
  ...over,
});

test("HEY-52: a reviewer's past ask goes through the live gates, and its Reading 2 is what is judged once the model accepts", async () => {
  const judged: string[] = [];
  const judge: Judge = async (_question, _person, auto) => { judged.push(auto); return { agrees: true, why: "same" }; };
  const accepted = await replayCase(reviewed(), { ...reviewDependencies("Yes."), judge });
  assert.deepEqual([accepted.kind, accepted.result, judged], ["review", "answered", ["read every line."]]);
  assert.equal(accepted.result === "answered" && accepted.answer, "read every line.", "what would be recorded, not the model's yes");
  const refused = await replayCase(reviewed(), reviewDependencies("No."));
  assert.equal(refused.result === "parked" && refused.why, "the answerer did not accept the departure");
  const barred: readonly [Partial<ReviewCase>, string][] = [
    [{ verdict: "no readings" }, "the verdict does not give both readings"],
    [{ planDecisions: null }, "it quotes no line of the plan's decisions"],
    [{ planDecisions: "- another decision entirely, about the writer" }, "it quotes no line of the plan's decisions"],
    [{ description: `## Decisions (Ann, 2026-11-01)\n\n* **Decision:** ${planDecision}` }, "it quotes a line of the ticket's own Decisions"],
    [{ verdict: reviewed().verdict.replace("read every line.", "publish every line.") }, "the question is about publishing, releasing or announcing, which a person answers"],
  ];
  const results = await Promise.all(barred.map(([over]) => replayCase(reviewed(over), reviewDependencies("Yes."))));
  assert.deepEqual(results.map((each) => [each.ticket, each.kind, each.result === "not-tried" && each.why]), barred.map(([, why]) => ["HEY-1", "review", why]));
});

test("HEY-663: a replayed review case that does not cite the reviewer's verdict is parked, and a run's own question that cites only its parent is answered", async () => {
  const uncited = await replayCase(reviewed(), dependencies("Yes."));
  assert.equal(uncited.result === "parked" && uncited.why, "the answerer did not cite the reviewer's verdict, and the rest may be the worker's own words");
  const unsure = await replayCase(reviewed(), { ...dependencies("Yes."), threshold: 0.99 });
  assert.equal(unsure.result === "parked" && unsure.why, "the answerer was 95% sure, under the 99% it needs", "a reply parked already keeps its own reason");
  const run = await replayCase(asked(), dependencies("agent-org"));
  assert.equal(run.result, "answered");
});

test("HEY-52: a replay of several at once keeps the cases' order and scores each kind apart", async () => {
  let running = 0;
  let most = 0;
  const ask = async () => {
    running += 1;
    most = Math.max(most, running);
    await new Promise((resolve) => setImmediate(resolve));
    running -= 1;
    return JSON.stringify({ answer: "yes, agent-org", confidence: 0.95, sources: ["the parent ticket A11-429", "the reviewer's verdict"], never: null });
  };
  const results = await replay([asked(), reviewed(), asked({ ticket: "A11-3" })], { ...dependencies("x"), ask }, { jobs: 2 });
  assert.equal(most, 2);
  assert.deepEqual(results.map((each) => each.ticket), ["A11-2", "HEY-1", "A11-3"]);
  const kinds = kindScoresOf(results);
  assert.deepEqual([kinds.run.score.cases, kinds.review.score.cases], [2, 1]);
});

test("HEY-52: a reviewer's past ask is put to the model with the ticket, and judged over the question it was asked", async () => {
  const prompts: string[] = [];
  const judged: string[] = [];
  const ask = async (prompt: string) => { prompts.push(prompt); return citingVerdict("yes")(); };
  const judge: Judge = async (question) => { judged.push(question); return { agrees: true, why: "" }; };
  const marked = [verdictSource, ...sources, { label: "a note", text: "nothing marked" }];
  await replay([reviewed({ sources: marked })], { ...dependencies("x"), ask, judge });
  for (const part of ["A reviewer found that a pull request departs from this decision", `The plan decision: "${planDecision}"`, "A plan decision is not a person's decision"]) {
    assert.ok(prompts[0].includes(part), part);
  }
  assert.ok(judged[0].includes(planDecision));
  const quoting = `## Decisions (Ann, 2026-11-01)\n\n* **Decision:** read every line of the file today`;
  const verdict = reviewed().verdict.replace("read every line.", "read every line of the file today.");
  const quoted = await replayCase(reviewed({ description: quoting, verdict }), reviewDependencies("yes"));
  assert.equal(quoted.result === "not-tried" && quoted.why, "the question quotes a decision of a person", "the ticket given to the never list is the case's own");
});

/**
 * The most cases that were put to the model at once under `limits`, and how many were replayed.
 * @param limits what holds the replay back
 */
async function mostAtOnce(limits: ReplayLimits): Promise<readonly number[]> {
  let running = 0;
  let most = 0;
  const ask = async () => {
    running += 1;
    most = Math.max(most, running);
    await new Promise((resolve) => setImmediate(resolve));
    running -= 1;
    return "{}";
  };
  const results = await replay([asked(), asked()], { ...dependencies("x"), ask }, limits);
  return [most, results.length];
}

test("HEY-52: a replay with no number of jobs runs one case at a time, and none below one", async () => {
  assert.deepEqual(await mostAtOnce({}), [1, 2]);
  assert.deepEqual(await mostAtOnce({ jobs: 0 }), [1, 2]);
});

test("HEY-622: each kind of past question is put to the model under its own rules", async () => {
  const prompts: string[] = [];
  const ask = async (prompt: string): Promise<string> => { prompts.push(prompt); return sure("Yes.")(); };
  for (const each of [asked(), reviewed()]) await replayCase(each, { ...dependencies("Yes."), ask });
  const [run, review] = prompts;
  assert.deepEqual([prompts.length, run.includes("ONLY if the sources below already settle it"), run.includes("by judging the evidence")], [2, true, false], "a run's own question");
  assert.deepEqual([review.includes("ONLY if the sources below already settle it"), review.includes("by judging the evidence")], [false, true], "a reviewer's ask");
});
