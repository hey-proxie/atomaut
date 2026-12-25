// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the code host, the reviewer, herdr and the clock are all injected fakes; nothing is spawned
/** module: HEY-100 -- a `needs a decision` verdict a person has answered gets a fresh review at the same head, which reads the answer (HEY-78: it never did, and the pull request stayed blocked until a dummy commit) */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { boardLogOf } from "../board-log/board-log-capture.ts";
import { isDecisionVerdictNote } from "../decisions/decision-verdict.ts";
import { APP_LOGIN, clock, HEAD, MINUTE, PLANNER, settled, standoffRun, trackerWith } from "./standoff/pool-standoff-fixture.ts";
import { MAX_FEEDBACK_ROUNDS } from "../queue/queue-transitions.ts";
import { logOf } from "../queue/run-log.ts";
import { MAX_RESULT_CHARS, sessionAnswersPath } from "../session-asks/session-answers.ts";
import { ticketDirectory } from "../ticket-source/ticket-paths.ts";
import type { TimedAnswer } from "./pool-decision-rereview.types.ts";

// eslint-disable-next-line clean-code/ts-types-in-types-file -- the type reads standoffRun's return, and a types file that imports the standoff fixture would make the no-project-names scan count the fixture as product code
type Run = Awaited<ReturnType<typeof standoffRun>>;

const DESCRIPTION = "## Why\n\nScore it.";
const DECIDED = "The speech is scored from a fresh fleet capture.";
const ASK = "Decide on NBF-1's plan decision: may the speech be scored from a fresh capture?";
const RESULT = "The owner decided: take the fresh capture.";

const NEEDS_DECISION = { state: "COMMENTED", body: `**Review of #1 at \`${HEAD}\`, by reviewer-1: needs a decision (CI run 41)**\n\nReading 1: hold the plan. Reading 2: accept the departure.\n` };


/** A finished run with no round left (`rounds` of them used), whose pull request the declared reviewer App asks a decision on at {@link HEAD}, with its card up. */
async function askedRun(rounds: number = MAX_FEEDBACK_ROUNDS): Promise<Run> {
  const run = await standoffRun({ first: NEEDS_DECISION, login: APP_LOGIN, rounds, descriptions: { "NBF-1": DESCRIPTION }, tracker: trackerWith(DESCRIPTION) });
  await run.pool.watchFeedback();
  await settled();
  assert.equal(isDecisionVerdictNote(run.entry().handedBack), true, "the board sees the App's verdict and asks the person");
  assert.equal(run.reviewer.started.length, 1);
  return run;
}

/** Writes the answers file of `run`'s board as its answer route does, one answer for each of `answers`, given `minute` minutes on the test's clock. */
function answerSession(run: Run, ...answers: readonly TimedAnswer[]): void {
  const file = sessionAnswersPath(run.fixture.settings.stateDir);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ answers: answers.map(({ minute, key = "NBF-1", ask = ASK, result = RESULT }) => ({ key, ask, at: 0, result, answeredAt: minute * MINUTE })) }));
}

const repliesOf = (run: Run) => run.reviewer.briefs.at(-1)?.rereview?.replies ?? [];

/** Sweeps `run`'s board again, later. */
async function sweepAgain(run: Run): Promise<void> {
  clock.ms += 10 * MINUTE;
  await run.pool.reviewNewHeads();
  await run.pool.watchFeedback();
  await settled();
}

test("HEY-100: a needs-a-decision verdict, then a recorded decision, leads to a new review at the unchanged head, with no round left", async () => {
  const run = await askedRun();
  await run.decide(`${DESCRIPTION}\n\n## Decisions\n\n- ${DECIDED}`);

  assert.deepEqual(run.reviewer.started.at(-1), run.ref);
  assert.equal(run.reviewer.started.length, 2);
  const rereview = run.reviewer.briefs.at(-1)?.rereview;
  assert.equal(rereview?.askedDecision, true);
  assert.ok(rereview?.decisions?.some(({ text }) => text.includes(DECIDED)), "the added line is in the brief");
  assert.equal(run.entry().rounds, MAX_FEEDBACK_ROUNDS, "a person's answer is not one of the run's rounds");
  assert.ok(logOf(run.fixture.store.get(), "NBF-1").some((event) => event.kind === "round" && event.cause === "rereview" && event.reason?.includes("the request for a decision was answered") === true));

  await sweepAgain(run);
  assert.equal(run.reviewer.started.length, 2, "the same answer starts nothing more");
});

test("HEY-365: a link recorded after a needs-a-decision verdict answers nothing, so no re-review starts", async () => {
  const run = await askedRun();
  await run.decide(`${DESCRIPTION}\n\n## Decisions (Dana, 2026-12-24)\n\n* **Decision:** Linked: NBF-1 blocks NBF-2: NBF-2 needs the route\n`);
  assert.equal(run.reviewer.started.length, 1);
  assert.equal(isDecisionVerdictNote(run.entry().handedBack), true, "the person is still asked");
});

test("HEY-100: a session ask answered after the verdict starts a re-review that quotes the answer", async () => {
  const run = await askedRun();
  answerSession(run, { minute: 28 });
  await run.pool.reviewNewHeads();

  assert.equal(run.reviewer.started.length, 2);
  assert.equal(run.reviewer.briefs.at(-1)?.rereview?.askedDecision, true);
  assert.deepEqual(repliesOf(run), [{ author: "the person's session", url: "", text: `Asked: ${ASK}\nAnswered: ${RESULT}` }]);
  assert.equal(run.reviewer.briefs.at(-1)?.rereview?.unsupported, undefined, "the board's own record of an answer is no unsupported claim");
  assert.equal(run.entry().rounds, MAX_FEEDBACK_ROUNDS);
  assert.ok(logOf(run.fixture.store.get(), "NBF-1").some((event) => event.kind === "round" && event.reason?.includes("by the session's answer") === true));

  await sweepAgain(run);
  assert.equal(run.reviewer.started.length, 2, "an answer older than the head's last look starts nothing");
});

for (const [which, answer] of [["given before the verdict", { minute: 15 }], ["to another ticket's ask", { minute: 28, key: "NBF-2" }]] as const) {
  test(`HEY-100: a session answer ${which} starts nothing`, async () => {
    const run = await askedRun();
    answerSession(run, answer);
    await sweepAgain(run);
    assert.equal(run.reviewer.started.length, 1);
    assert.equal(isDecisionVerdictNote(run.entry().handedBack), true, "the person is still asked");
  });
}

test("HEY-100: a long ask is cut, and the answer is still quoted", async () => {
  const run = await askedRun();
  answerSession(run, { minute: 28, ask: "x".repeat(MAX_RESULT_CHARS) });
  await run.pool.reviewNewHeads();
  const [reply] = repliesOf(run);
  assert.ok(reply.text.length <= MAX_RESULT_CHARS, `${reply.text.length}`);
  assert.ok(reply.text.endsWith(`Answered: ${RESULT}`), reply.text.slice(-200));
});

test("HEY-100: the re-review waits while the worker is working, and starts once it has stopped", async () => {
  const run = await askedRun();
  run.fixture.store.set({ ...run.fixture.store.get(), entries: [{ ...run.entry(), phase: "running", handedBack: undefined }] });
  answerSession(run, { minute: 28 });
  await run.pool.reviewNewHeads();
  assert.equal(run.reviewer.started.length, 1);

  run.endRound();
  await run.pool.reviewNewHeads();
  assert.equal(run.reviewer.started.length, 2);
});

test("HEY-100: an answers file that cannot be read counts as no answer, and is said once", async () => {
  const run = await askedRun();
  const file = sessionAnswersPath(run.fixture.settings.stateDir);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, "not JSON");
  const lines = await boardLogOf(async () => {
    await run.pool.reviewNewHeads();
    await run.pool.reviewNewHeads();
  });
  assert.equal(run.reviewer.started.length, 1);
  assert.equal(lines.filter((line) => line.includes("session-answers.json")).length, 1, lines.join(""));
});

test("HEY-100: a worker's own reply to a needs-a-decision verdict is held to the round cap, so it cannot loop the board", async () => {
  const run = await askedRun();
  run.reply("I still think the plan's premise is false.", 28);
  await run.pool.reviewNewHeads();
  assert.equal(run.reviewer.started.length, 1);
});

test("HEY-100: a worker's own reply to a needs-a-decision verdict counts as one of the run's rounds", async () => {
  const run = await askedRun(0);
  run.reply("I still think the plan's premise is false.", 28);
  await run.pool.reviewNewHeads();
  assert.equal(run.reviewer.started.length, 2);
  assert.equal(run.entry().rounds, 1);
});

test("HEY-100: only the replies a re-review quotes are held up as unsupported claims, so a long thread does not swell its prompt", async () => {
  const run = await askedRun(0);
  const claims = Array.from({ length: 12 }, (_, index) => `The chairman decided it, as reply ${index} says.`);
  for (const [index, claim] of claims.entries()) run.reply(claim, 21 + index);
  clock.ms = 40 * MINUTE;
  await run.pool.reviewNewHeads();
  assert.deepEqual(repliesOf(run).map(({ text }) => text), claims.slice(2), "the newest ten are quoted");
  assert.deepEqual(run.reviewer.briefs.at(-1)?.rereview?.unsupported, claims.slice(2));
});

test("HEY-100: a blocked head whose worker is working is left alone before its plan is read", async () => {
  const run = await standoffRun({ plan: "# Plan\n\n## Decisions made without a person\n\n- Technical: keep the limit.\n", tickets: { plan: PLANNER.plan } });
  run.fixture.store.set({ ...run.fixture.store.get(), entries: [{ ...run.entry(), phase: "running" }] });
  mkdirSync(join(ticketDirectory(run.fixture.settings, "NBF-1"), "paths", "NBF-1-0002-plan-broken.md"));
  const lines = await boardLogOf(() => run.pool.reviewNewHeads());
  assert.deepEqual(lines.filter((line) => line.includes("plan's decisions are unknown")), []);
});
