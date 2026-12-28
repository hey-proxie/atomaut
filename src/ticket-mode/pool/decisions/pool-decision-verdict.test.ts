/** module: HEY-82 -- a pull request that departs from a plan decision whose premise it shows is false gets `needs a decision`, and the board asks a person with both readings instead of looping on a block (A11-583, three rounds) */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import { decisionRoute } from "../../decisions/decision-route.ts";
import { ticketReadOf } from "../../ticket-source/ticket-read.ts";
import { runStatus } from "../../board-view/pull-status-and-notes.ts";
import { isDecisionVerdictNote } from "../../decisions/decision-verdict.ts";
import { MAX_FEEDBACK_ROUNDS } from "../../queue/queue-transitions.ts";
import { reasonOf } from "../../board-view/run-reason.ts";
import { logOf } from "../../queue/run-log.ts";
import { clock, HEAD, MINUTE, PLANNER, refusedFile, settled, standoffRun, trackerWith } from "../standoff/pool-standoff-fixture.ts";
import { readReviewerMemory, REVIEWER_LOGIN, reviewerMemoryPath, reviewVerdict, writeReviewerMemory } from "../../reviewer-port/reviewer-port.ts";
import { sessionAnswersPath } from "../../session-asks/session-answers.ts";
import type { BriefWithDecisions, PullReviews, SessionFixture, SessionAnswer, PoolSweeps } from "./pool-decision-verdict.types.ts";

const PLAN = "# Plan\n\n## Decisions made without a person\n\n- Technical: no new fleet capture is needed; the round-1 fleet records already hold the speech.\n";

/** The two readings a `needs a decision` verdict carries, under its quoted decision. */
const READINGS = [
  "> no new fleet capture is needed; the round-1 fleet records already hold the speech",
  "Reading 1 (hold the plan): score the speech in the round-1 records. They were never committed (README, `captures/`), so it cannot be met.",
  "Reading 2 (accept the departure): record `the speech is scored from a fresh fleet capture`; the README documents the loss and the capture.",
].join("\n\n");

/** The departing pull request's own description: why the decision's premise is false. */
const DEPARTURE = "The round-1 fleet records were never committed and are lost, so this takes a fresh fleet capture. See the README.";

const NEEDS_DECISION = { state: "COMMENTED", body: `**Review of #1 at \`${HEAD}\`, by reviewer-1: needs a decision (CI run 41)**\n\n${READINGS}\n` };

const assertAsksPerson = (entry: Parameters<typeof runStatus>[0], url: string) => {
  assert.equal(runStatus(entry), "needs-you");
  const card = reasonOf(entry).line ?? "";
  assert.ok(card.startsWith(`contradicts a recorded decision — The reviewer asks for a decision on ${url} at \`${HEAD}\`: `), card);
  assert.ok(card.includes("Reading 1 (hold the plan)"), card);
  assert.ok(card.includes("Reading 2 (accept the departure)"), card);
  assert.ok(card.includes("no new fleet capture is needed"), card);
};

test("HEY-82: a documented departure from a plan decision reads needs-a-decision and raises a Needs-you card with both readings, and no round", async () => {
  const { fixture, pool, pull, url, entry, reviewer } = await standoffRun({ plan: PLAN, first: NEEDS_DECISION, pullBody: DEPARTURE, tickets: { plan: PLANNER.plan } });
  assert.ok(reviewer.briefs[0]?.planDecisions?.includes("no new fleet capture is needed"), "the reviewer is briefed with the decision the pull request departs from");
  assert.equal(reviewVerdict(pull.reviews, HEAD), "needs-decision");

  await pool.watchFeedback();
  await settled();
  assertAsksPerson(entry(), url);
  assert.equal(entry().phase, "finished", "no worker round: a worker cannot change the plan");
  assert.equal(logOf(fixture.store.get(), "NBF-1").filter(({ kind }) => kind === "needs-you").length, 1);
  assert.deepEqual(reviewer.reposted, [], "the comment is the posted verdict, so nothing is posted again");
  assert.deepEqual(reviewer.reprompted, []);
  assert.equal(reviewer.started.length, 1, "and no second reviewer is started for the head");

  clock.ms += 600 * MINUTE;
  await pool.reviewNewHeads();
  await pool.watchFeedback();
  await settled();
  assertAsksPerson(entry(), url);
  assert.equal(logOf(fixture.store.get(), "NBF-1").filter(({ kind }) => kind === "needs-you").length, 1);
});

test("HEY-82: the card goes when the head moves", async () => {
  const { pool, host, url, entry } = await standoffRun({ plan: PLAN, first: NEEDS_DECISION });
  await pool.watchFeedback();
  await settled();
  assert.equal(runStatus(entry()), "needs-you");

  const pull = host.pullAt(url)!;
  pull.head = "h2";
  await pool.reviewNewHeads();
  await pool.watchFeedback();
  await settled();
  assert.equal(entry().handedBack, undefined);
});

test("HEY-82: the person's Decision clears the card and has the head reviewed again, told that its own review was a comment", async () => {
  const description = "## Why\n\nScore it.";
  const { fixture, pool, entry, reviewer, decide } = await standoffRun({ plan: PLAN, first: NEEDS_DECISION, descriptions: { "NBF-1": description }, tracker: trackerWith(description) });
  await pool.watchFeedback();
  await settled();

  await decide(`${description}\n\n## Decisions\n\n- The speech is scored from a fresh fleet capture.`);
  assert.equal(reviewer.started.length, 2);
  assert.equal(reviewer.briefs.at(-1)?.rereview?.askedDecision, true);
  assert.ok(JSON.stringify(fixture.store.get()).includes("the request for a decision was answered"), "the round says what was answered, which was no block");
  await pool.watchFeedback();
  await settled();
  assert.equal(entry().handedBack, undefined);
});

const DESCRIPTION = "## Why\n\nScore it.";
const ANSWER = "The speech is scored from a fresh fleet capture.";

/** `add_decision` as the board serves it: the `tracker` alone is written, and the run's copy of the ticket is not touched. */
async function addDecision(tracker: ReturnType<typeof trackerWith>): Promise<void> {
  const [status] = await decisionRoute({ source: tracker, now: () => clock.ms }, "NBF-1", { text: ANSWER });
  assert.equal(status, 200);
}

/** A run whose card asks the decision, over a tracker that holds its ticket. */
async function askedRun() {
  const tracker = trackerWith(DESCRIPTION);
  const run = await standoffRun({ plan: PLAN, first: NEEDS_DECISION, descriptions: { "NBF-1": DESCRIPTION }, tracker });
  await run.pool.watchFeedback();
  await settled();
  assert.equal(isDecisionVerdictNote(run.entry().handedBack), true);
  return { ...run, tracker };
}

const decidedLines = (brief: BriefWithDecisions | undefined): string => (brief?.rereview?.decisions ?? []).map(({ text }) => text).join("\n");

for (const [which, briefed] of [["the board also starts a round that meets it", true], ["no round is due", false]] as const) {
  test(`HEY-82: a Decision added with add_decision clears the card and has the head reviewed again with it, when ${which}`, async () => {
    const { fixture, pool, entry, reviewer, tracker } = await askedRun();
    if (briefed) fixture.store.set({ ...fixture.store.get(), entries: [{ ...entry(), briefedAgainst: ticketReadOf({ description: DESCRIPTION }, 0) }] });
    await addDecision(tracker);
    await pool.refreshTracker();
    await settled();
    assert.equal(entry().phase, briefed ? "queued" : "finished");
    if (briefed) fixture.store.set({ ...fixture.store.get(), entries: [{ ...entry(), phase: "finished", finishedAt: clock.ms }] });

    await pool.reviewNewHeads();
    assert.equal(reviewer.started.length, 2);
    assert.ok(decidedLines(reviewer.briefs.at(-1)).includes(ANSWER), "the re-review is told the Decision");
    await pool.watchFeedback();
    await settled();
    assert.equal(isDecisionVerdictNote(entry().handedBack), false, entry().handedBack);
  });
}

test("HEY-82: a question first asked of a look that knew no Decisions is still answered by the Decision added after it", async () => {
  const { fixture, host, reviewer, url, entry, tracker } = await askedRun();
  const path = reviewerMemoryPath(fixture.settings.stateDir);
  const { memory } = readReviewerMemory(path);
  delete memory.looks.get(`${url}@${HEAD}`)!.decisions;
  writeReviewerMemory(path, memory);
  const pool = fixture.restart({ codeHost: host, reviewer, source: tracker });
  await pool.reviewNewHeads();

  await addDecision(tracker);
  await pool.refreshTracker();
  await pool.reviewNewHeads();
  assert.equal(reviewer.started.length, 2);
  await pool.watchFeedback();
  await settled();
  assert.equal(isDecisionVerdictNote(entry().handedBack), false, entry().handedBack);
});

/** A block at `h1`, then a rebase that keeps the patch, where the re-reader's `needs a decision` at `h2` is refused by the door for good, `minutes` after its reviewer started: the card is up and the person has not answered. */
async function refusedAfterRebase(minutes = 0) {
  const tracker = trackerWith(DESCRIPTION);
  const { fixture, host, pool, pull, url, entry, reviewer } = await standoffRun({ plan: PLAN, descriptions: { "NBF-1": DESCRIPTION }, tracker });
  pull.head = "h2";
  await pool.reviewNewHeads();
  assert.equal(reviewer.started.length, 2, "the new head gets a reviewer");
  const file = join(temporaryDirectory("asks-verdict-"), "refused-verdict.md");
  writeFileSync(file, NEEDS_DECISION.body.replace(`\`${HEAD}\``, "`h2`"));
  clock.ms += minutes * MINUTE;
  Object.assign(reviewer, { repostVerdict: async () => ({ refusal: "a second review at an equal patch", final: true }) });
  reviewer.wrote({ pr: url, head: "h2" }, file);

  await pool.reviewNewHeads();
  await pool.watchFeedback();
  await settled();
  assert.ok(entry().handedBack?.startsWith(`The reviewer asks for a decision on ${url} at \`h2\`: `), entry().handedBack);
  const reposts = () => readReviewerMemory(reviewerMemoryPath(fixture.settings.stateDir)).memory.reposts.get(`${url}@h2`);
  return { fixture, host, pool, url, entry, reviewer, tracker, reposts };
}

test("HEY-82: after a rebase that keeps the patch, a `needs a decision` the door refuses still reaches the person, and nothing is retried until they answer", async () => {
  const { pool, entry, reviewer, tracker, reposts } = await refusedAfterRebase();
  clock.ms += 600 * MINUTE;
  await pool.reviewNewHeads();
  await pool.watchFeedback();
  await settled();
  assert.equal(reviewer.started.length, 2, "another reviewer would only ask the same");
  assert.equal(isDecisionVerdictNote(entry().handedBack), true);
  assert.equal(reposts()?.retryAt, undefined, "and none is announced while the person has not answered");

  await addDecision(tracker);
  await pool.refreshTracker();
  await pool.reviewNewHeads();
  await pool.watchFeedback();
  await settled();
  assert.equal(isDecisionVerdictNote(entry().handedBack), false, entry().handedBack);
  await pool.reviewNewHeads();
  assert.equal(reviewer.started.length, 3, "and the head is reviewed again, with the answer");
  assert.ok(reviewer.briefs.at(-1)?.decisions?.includes(ANSWER));
});

test("HEY-82: a fresh reviewer that cannot be started after the answer is tried again after the usual wait, not on every sweep", async () => {
  const { pool, reviewer, tracker, reposts } = await refusedAfterRebase();
  clock.ms += 600 * MINUTE;
  await addDecision(tracker);
  await pool.refreshTracker();
  await pool.reviewNewHeads();
  Object.assign(reviewer, { start: async () => ({ refusal: "herdr said no" }) });
  await pool.reviewNewHeads();
  assert.ok((reposts()?.retryAt ?? 0) > clock.ms, `${reposts()?.retryAt} is not later than ${clock.ms}`);
});

test("HEY-82: once the person has decided the card does not come back, and the head is reviewed again with no round left (HEY-100)", async () => {
  const description = "## Why\n\nScore it.";
  const { pool, entry, reviewer, decide } = await standoffRun({ plan: PLAN, first: NEEDS_DECISION, rounds: MAX_FEEDBACK_ROUNDS, descriptions: { "NBF-1": description }, tracker: trackerWith(description) });
  await pool.watchFeedback();
  await settled();
  assert.equal(isDecisionVerdictNote(entry().handedBack), true);

  await decide(`${description}\n\n## Decisions\n\n- The speech is scored from a fresh fleet capture.`);
  assert.equal(reviewer.started.length, 2);
  await pool.watchFeedback();
  await settled();
  assert.equal(isDecisionVerdictNote(entry().handedBack), false, entry().handedBack);
  assert.equal(entry().rounds, MAX_FEEDBACK_ROUNDS);
});

test("HEY-82: a re-review the door refuses as needs-a-decision raises the card, opens no stand-off, and never reaches the deciding agent", async () => {
  const { pool, host, url, entry, startRereview, refuseRereview, reviewer } = await standoffRun({ plan: PLAN, tickets: PLANNER });
  await startRereview("The records were lost, so I took a fresh capture; the README documents it.");
  assert.equal(reviewer.briefs.at(-1)?.rereview?.askedDecision, undefined, "the standing review is a block");
  await refuseRereview(refusedFile("needs a decision", READINGS));

  await pool.watchFeedback();
  await settled();
  assertAsksPerson(entry(), url);
  assert.equal(entry().standoff, undefined);
  assert.ok(host.pullAt(url)!.replies.length > 0);
  assert.ok(host.calls.some((call) => call.startsWith("commentOnPull")), `the refused verdict is on the pull request: ${host.calls.join(", ")}`);
  const scan = reviewer.verdictFileOf.bind(reviewer);
  let scans = 0;
  Object.assign(reviewer, { verdictFileOf: (ref: Parameters<typeof scan>[0]) => { scans += 1; return scan(ref); } });

  clock.ms += 600 * MINUTE;
  await pool.reviewNewHeads();
  await pool.watchFeedback();
  await settled();
  assert.equal(entry().standoff, undefined);
  assert.equal(entry().phase, "finished");
  assertAsksPerson(entry(), url);
  assert.equal(scans, 0, "the card is read from what was kept, not from the reviewer's checkout on every sweep");
});

test("HEY-82: a comment of another account, or a comment of the reviewer's that is no verdict, asks nothing", () => {
  const review = (author: string, body: string) => ({ author, state: "COMMENTED", commit: HEAD, at: 1, body });
  assert.equal(reviewVerdict([review("someone", NEEDS_DECISION.body)], HEAD), null);
  assert.equal(reviewVerdict([review(REVIEWER_LOGIN, "This needs a decision, I think.")], HEAD), null);
  assert.equal(reviewVerdict([review(REVIEWER_LOGIN, NEEDS_DECISION.body)], HEAD), "needs-decision");
});

for (const [who, asked] of [["the board's own round", false], ["the deciding agent", true]] as const) {
  test(`HEY-82: a block that has stood past the stale limit, with a decision asked over it, is not sent to ${who}`, async () => {
    const { fixture, pool, url, entry, startRereview, refuseRereview, reply } = await standoffRun({ plan: PLAN, tickets: PLANNER });
    await pool.watchFeedback();
    await settled();
    if (asked) fixture.store.set({ ...fixture.store.get(), entries: [{ ...entry(), blockAsked: { [url]: HEAD } }] });
    clock.ms += 2 * MINUTE;
    reply("The block is wrong: the records are gone.", 31);
    await startRereview("The records were lost, so I took a fresh capture; the README documents it.");
    await refuseRereview(refusedFile("needs a decision", READINGS));

    clock.ms += 600 * MINUTE;
    await pool.watchFeedback();
    await settled();
    assert.equal(entry().phase, "finished");
    assert.equal(entry().standoff, undefined);
    assertAsksPerson(entry(), url);
  });
}

/** The reviewer's approval of the head, made at `at`, added to the reviews of `pull` as the code host lists them and its feedback read says them. */
const approveAt = (pull: PullReviews, at: number): void => {
  const approval = { author: REVIEWER_LOGIN, state: "APPROVED", commit: HEAD, at, body: "**Review of #1: convinced (CI run 42)**\n\nThe question is answered.\n" };
  Object.assign(pull, { reviews: [...(pull.reviews as readonly unknown[]), approval] });
};

test("HEY-118: an approval at the same head after a needs-a-decision clears the card at the next watch, with no reviewer look in between", async () => {
  const { pool, pull, entry } = await standoffRun({ plan: PLAN, first: NEEDS_DECISION });
  await pool.watchFeedback();
  await settled();
  assert.equal(isDecisionVerdictNote(entry().handedBack), true);
  assert.equal(runStatus(entry()), "needs-you");

  await pool.watchFeedback();
  await settled();
  assert.equal(isDecisionVerdictNote(entry().handedBack), true, "control: with no approval the card stays");

  clock.ms += MINUTE;
  approveAt(pull, clock.ms);
  await pool.watchFeedback();
  await settled();
  assert.equal(isDecisionVerdictNote(entry().handedBack), false, entry().handedBack);
  assert.notEqual(runStatus(entry()), "needs-you");
});

test("HEY-118: the pull request merging clears the card although the tracker still lists it open", async () => {
  const { pool, host, url, entry } = await standoffRun({ plan: PLAN, first: NEEDS_DECISION });
  await pool.watchFeedback();
  await settled();
  assert.equal(isDecisionVerdictNote(entry().handedBack), true);

  host.pullAt(url)!.state = "merged";
  await pool.reviewNewHeads();
  assert.equal(entry().pullStates?.[url], undefined, "the tracker has not said it merged");
  await pool.watchFeedback();
  await settled();
  assert.equal(isDecisionVerdictNote(entry().handedBack), false, entry().handedBack);
  assert.notEqual(runStatus(entry()), "needs-you");
});

test("HEY-118: a pull request that is open and not read yet keeps the card, as the restart guard intends", async () => {
  const { fixture, pool, host, reviewer, entry } = await standoffRun({ plan: PLAN, first: NEEDS_DECISION });
  await pool.watchFeedback();
  await settled();
  assert.equal(isDecisionVerdictNote(entry().handedBack), true);

  const restarted = fixture.restart({ codeHost: host, reviewer });
  await restarted.watchFeedback();
  await settled();
  assert.equal(isDecisionVerdictNote(entry().handedBack), true, "no look has read the pull request since the restart, and it is still open");
});

test("HEY-118: the pull request merging clears the card although the tracker lists it `open`", async () => {
  const { fixture, pool, host, url, entry } = await standoffRun({ plan: PLAN, first: NEEDS_DECISION });
  await pool.watchFeedback();
  await settled();
  fixture.store.set({ ...fixture.store.get(), entries: [{ ...entry(), pullStates: { [url]: "open" } }] });
  assert.equal(isDecisionVerdictNote(entry().handedBack), true);

  host.pullAt(url)!.state = "merged";
  await pool.reviewNewHeads();
  await pool.watchFeedback();
  await settled();
  assert.equal(isDecisionVerdictNote(entry().handedBack), false, entry().handedBack);
});

test("HEY-118: A11-623's order, a question, then an approval at the same head, then the merge with no look between, leaves no needs-you at any watch", async () => {
  const { pool, host, pull, url, entry } = await standoffRun({ plan: PLAN, first: NEEDS_DECISION });
  await pool.watchFeedback();
  await settled();
  assert.equal(runStatus(entry()), "needs-you");

  clock.ms += MINUTE;
  approveAt(pull, clock.ms);
  await pool.watchFeedback();
  await settled();
  assert.notEqual(runStatus(entry()), "needs-you", "the approval alone clears it");

  host.pullAt(url)!.state = "merged";
  await pool.reviewNewHeads();
  await pool.watchFeedback();
  await settled();
  assert.equal(isDecisionVerdictNote(entry().handedBack), false, entry().handedBack);
  assert.notEqual(runStatus(entry()), "needs-you", "and the merge leaves it cleared");
});

const ASK = "Decide on NBF-1's plan decision: may the speech be scored from a fresh capture?";
const RESULT = "The owner decided: take the fresh capture.";

/** The answers file of `fixture`'s board as its answer route writes it: one answer for each of `answers`, given `minute` minutes on the test's clock. */
function answerSession(fixture: SessionFixture, ...answers: readonly SessionAnswer[]): void {
  const file = sessionAnswersPath(fixture.settings.stateDir);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ answers: answers.map(({ minute, key = "NBF-1" }) => ({ key, ask: ASK, at: 0, result: RESULT, answeredAt: minute * MINUTE })) }));
}

const SESSION_REPLY = { author: "the person's session", url: "", text: `Asked: ${ASK}\nAnswered: ${RESULT}` };

/** A sweep of the board `pool`, ten minutes later. */
async function sweepLater(pool: PoolSweeps): Promise<void> {
  clock.ms += 10 * MINUTE;
  await pool.reviewNewHeads();
  await pool.watchFeedback();
  await settled();
}

/** A block at `HEAD` that the worker answered, whose re-review is refused by the door as `needs a decision` `minutes` after it started, with the card up. */
async function refusedOverBlock() {
  const run = await standoffRun({ plan: PLAN, tickets: PLANNER, descriptions: { "NBF-1": DESCRIPTION }, tracker: trackerWith(DESCRIPTION) });
  await run.startRereview("The records were lost, so I took a fresh capture; the README documents it.");
  clock.ms += 5 * MINUTE;
  await run.refuseRereview(refusedFile("needs a decision", READINGS));
  await run.pool.watchFeedback();
  await settled();
  assertAsksPerson(run.entry(), run.url);
  return { ...run, rounds: run.entry().rounds };
}

test("HEY-146: a re-review the door refuses as needs-a-decision over a block is re-reviewed once a session ask is answered, with the answer quoted, no round counted, and the brief still a block's", async () => {
  const { fixture, pool, entry, reviewer, rounds } = await refusedOverBlock();
  assert.equal(reviewer.started.length, 2);
  answerSession(fixture, { minute: 40 });
  await sweepLater(pool);

  assert.equal(reviewer.started.length, 3);
  const { rereview } = reviewer.briefs.at(-1) ?? {};
  assert.deepEqual(rereview?.replies, [SESSION_REPLY]);
  assert.equal(rereview?.askedDecision, undefined, "the standing review is a block, so the door refuses a second verdict");
  assert.equal(rereview?.unsupported, undefined);
  assert.equal(entry().rounds, rounds, "a person's answer is none of the run's rounds");
  assert.equal(isDecisionVerdictNote(entry().handedBack), false, entry().handedBack);
  assert.ok(JSON.stringify(fixture.store.get()).includes("the request for a decision was answered by the session's answer to an ask"));

  await sweepLater(pool);
  assert.equal(reviewer.started.length, 3, "the same answer starts nothing more");
});

test("HEY-146: a Decisions change over a refused ask is no round either", async () => {
  const { pool, entry, reviewer, rounds, decide } = await refusedOverBlock();
  await decide(`${DESCRIPTION}\n\n## Decisions\n\n- ${ANSWER}`);
  await pool.watchFeedback();
  await settled();
  assert.equal(reviewer.started.length, 3);
  assert.equal(entry().rounds, rounds);
  assert.equal(isDecisionVerdictNote(entry().handedBack), false, entry().handedBack);
});

test("HEY-146: after a rebase that keeps the patch, a session answer to the refused needs-a-decision starts a fresh reviewer whose brief carries the answer", async () => {
  const { fixture, pool, entry, reviewer } = await refusedAfterRebase(5);
  answerSession(fixture, { minute: 40 });
  await sweepLater(pool);
  await sweepLater(pool);

  assert.equal(reviewer.started.length, 3);
  const brief = reviewer.briefs.at(-1);
  assert.deepEqual(brief?.rereview?.replies, [SESSION_REPLY]);
  assert.equal(brief?.rereview?.askedDecision, undefined, "the earlier commit's block stands at an equal patch");
  assert.equal(isDecisionVerdictNote(entry().handedBack), false, entry().handedBack);

  await sweepLater(pool);
  assert.equal(reviewer.started.length, 3, "the same answer starts nothing more");
});

test("HEY-146: after a rebase, a Decisions change reaches the fresh reviewer as a re-review's answer too", async () => {
  const { pool, reviewer, tracker } = await refusedAfterRebase();
  await addDecision(tracker);
  await pool.refreshTracker();
  await pool.reviewNewHeads();
  await pool.watchFeedback();
  await settled();
  await pool.reviewNewHeads();
  assert.equal(reviewer.started.length, 3);
  const brief = reviewer.briefs.at(-1);
  assert.ok(decidedLines(brief).includes(ANSWER), "the re-review is told the Decision");
  assert.ok(brief?.decisions?.includes(ANSWER), "and the ticket's Decisions still carry it");
});

for (const [which, answers] of [["given before the ask was refused", [{ minute: 33 }]], ["to another ticket's ask", [{ minute: 40, key: "NBF-2" }]]] as const) {
  test(`HEY-146: a session answer ${which} answers nothing, over a block`, async () => {
    const { fixture, pool, entry, reviewer, url } = await refusedOverBlock();
    answerSession(fixture, ...answers);
    await sweepLater(pool);
    assert.equal(reviewer.started.length, 2);
    assertAsksPerson(entry(), url);
  });

  test(`HEY-146: a session answer ${which} answers nothing, after a rebase`, async () => {
    const { fixture, pool, entry, reviewer } = await refusedAfterRebase(10);
    answerSession(fixture, ...answers.map(({ minute, ...rest }) => ({ ...rest, minute: minute === 33 ? 35 : minute })));
    await sweepLater(pool);
    await sweepLater(pool);
    assert.equal(reviewer.started.length, 2);
    assert.equal(isDecisionVerdictNote(entry().handedBack), true, "the person is still asked");
  });
}

test("HEY-146: a look kept before the ask was timed still reads, and counts the answers given since the look began", async () => {
  const { fixture, host, reviewer, tracker, url } = await refusedAfterRebase(10);
  const path = reviewerMemoryPath(fixture.settings.stateDir);
  const { memory } = readReviewerMemory(path);
  const look = memory.looks.get(`${url}@h2`)!;
  assert.ok((look.askedAt ?? 0) > look.at, "the ask is kept after the look began");
  delete look.askedAt;
  writeReviewerMemory(path, memory);
  assert.equal(readReviewerMemory(path).memory.looks.get(`${url}@h2`)?.asked !== undefined, true);
  const pool = fixture.restart({ codeHost: host, reviewer, source: tracker });
  await pool.reviewNewHeads();
  assert.equal(reviewer.started.length, 2);

  answerSession(fixture, { minute: 35 });
  await sweepLater(pool);
  await sweepLater(pool);
  assert.equal(reviewer.started.length, 3, "an answer given after the look began, and before the ask was kept, answers a look that has no time for its ask");
});

test("HEY-535: a note flagged again once the answerer lets go, which then fails, is logged and rejects nothing", async () => {
  const tracker = trackerWith(PLAN);
  const held = Promise.withResolvers<null>();
  const { fixture, pool } = await standoffRun({ plan: PLAN, first: { ...NEEDS_DECISION, body: `${NEEDS_DECISION.body}\nI recommend Reading 2.\n` }, tickets: { autoAnswerReviews: true }, tracker: { ...tracker, read: () => held.promise } });
  await pool.watchFeedback();
  const said: string[] = [];
  const [{ write }, { get }] = [process.stderr, fixture.store];
  process.stderr.write = ((chunk: unknown) => said.push(String(chunk)) > 0) as typeof write;
  fixture.store.get = () => { throw new Error("the store is gone"); };
  try {
    held.resolve(null);
    await settled();
  } finally {
    process.stderr.write = write;
    fixture.store.get = get;
  }
  assert.match(said.join(""), /NBF-1: its note could not be flagged again: the store is gone/);
});
