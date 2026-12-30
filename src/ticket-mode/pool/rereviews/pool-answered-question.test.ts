/** module: HEY-466 -- an answered `needs a decision` calls nobody until a new review asks, or no re-review starts in time (A11-1019: it came back for a minute, between the decision and the re-review) */
import assert from "node:assert/strict";
import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";

import { present } from "../../../lib/present.ts";
import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import { runStatus } from "../../board-view/pull-status-and-notes/status-and-holds.ts";
import { ANSWERED_WAIT_MS } from "../../decisions/answered-question.ts";
import { judgeQuestion } from "../../pool-reviewers/pool-answered-question.ts";
import { logOf } from "../../queue/run-log.ts";
import { recordAnswer } from "../../queue/ticket-reads/queue-answer.ts";
import type { Look } from "../../reviewer-port/reviewer-memory-file.types.ts";
import { readReviewerMemory, REVIEWER_LOGIN } from "../../reviewer-port/reviewer-port.ts";
import { sessionAnswersPath } from "../../session-asks/session-answers.ts";
import { ticketReadOf } from "../../ticket-source/ticket-read.ts";
import type { PoolContext } from "../pool-context.types.ts";
import { decisionAskedOf } from "../standoff/pool-standoff/decision-asked.ts";
import { clock, HEAD, MINUTE, refusedFile, settled, standoffRun, trackerWith } from "../standoff/pool-standoff-fixture.ts";
import type { AskedRun } from "./pool-answered-question.types.ts";

const DESCRIPTION = "## Why\n\nScore it.";
const DECIDED = `${DESCRIPTION}\n\n## Decisions\n\n- The speech is scored from a fresh fleet capture.`;

const asking = (head: string, question: string) => ({ state: "COMMENTED", body: `**Review of #1 at \`${head}\`, by reviewer-1: needs a decision (CI run 41)**\n\n${question}\n` });

const LATE = /: the ticket has a newer answer, but no re-review has started in 15 minutes\n\n> /;
const ENDED = /: the ticket has a newer answer, but its re-review ended with no verdict\n\n> /;

/** A finished run whose card asks the reviewer's decision. */
async function askedRun(): Promise<AskedRun> {
  const tracker = trackerWith(DESCRIPTION);
  const run = await standoffRun({ first: asking(HEAD, "Reading 1 or reading 2?"), descriptions: { "NBF-1": DESCRIPTION }, tracker });
  await run.pool.watchFeedback();
  await settled();
  assert.equal(runStatus(run.entry()), "needs-you");
  return { ...run, tracker };
}

const needsYouOf = (run: AskedRun): number => logOf(run.fixture.store.get(), "NBF-1").filter(({ kind }) => kind === "needs-you").length;

async function look(run: AskedRun): Promise<void> {
  await run.pool.reviewNewHeads();
  await watch(run);
}

async function watch(run: AskedRun): Promise<void> {
  await run.pool.watchFeedback();
  await settled();
}

/** The ticket of `run` now says `description`, as the run's copy reads it, with no look taken. */
async function record(run: AskedRun, description: string): Promise<void> {
  await run.tracker.updateTicketText?.("NBF-1", { description });
  run.fixture.store.set(recordAnswer(run.fixture.store.get(), "NBF-1", ticketReadOf({ description }, clock.ms)));
}

/** The reviewer of `run` ends its turn with nothing posted, and its pane goes. */
async function endReviewer(run: AskedRun): Promise<void> {
  run.reviewer.wrote(run.ref, null);
  await run.reviewer.close(run.ref);
}

/** A new review of the reviewer's on `run`, posted now at `head`, asking `question`. */
function postReview(run: AskedRun, head: string, question: string): void {
  const pull = present(run.host.pullAt(run.url), "the pull request at the run's url");
  pull.head = head;
  const { state, body } = asking(head, question);
  pull.reviews = [...pull.reviews, { author: REVIEWER_LOGIN, state, commit: head, at: clock.ms, body }];
}

/** The reviewer of `run` refuses every start. */
const refuseStarts = (run: AskedRun): void => run.reviewer.refuseWith("no checkout could be made");

test("HEY-466: an answered question raises no second item before a new review, with a round that ends with no commit between", async () => {
  const run = await askedRun();
  await record(run, DECIDED);
  run.endRound();
  await watch(run);
  assert.equal(run.entry().handedBack, undefined, "the read made before the decision still carries the question");

  await look(run);
  assert.equal(run.reviewer.started.length, 2);
  assert.equal(run.entry().handedBack, undefined, "with the re-review live");

  refuseStarts(run);
  await endReviewer(run);
  clock.ms += MINUTE;
  await look(run);
  assert.equal(run.reviewer.started.length, 2, "nothing else was started");
  assert.equal(run.entry().handedBack, undefined, "with the re-reviewer not live and nothing posted");
  assert.equal(needsYouOf(run), 1);
});

for (const [where, head] of [["at the same head", HEAD], ["at a new head", "h2"]] as const) {
  test(`HEY-466: a new review that asks again ${where} raises the item again`, async () => {
    const run = await askedRun();
    await run.decide(DECIDED);
    await watch(run);
    assert.equal(run.entry().handedBack, undefined);

    clock.ms += MINUTE;
    postReview(run, head, "And which fixture?");
    await endReviewer(run);
    await look(run);
    assert.equal(runStatus(run.entry()), "needs-you");
    assert.ok(run.entry().handedBack?.includes("And which fixture?"), run.entry().handedBack);
    assert.equal(needsYouOf(run), 2);
  });
}

test("HEY-466: with no re-review started, the item comes back at 15 minutes, says so, and goes when one starts", async () => {
  const run = await askedRun();
  refuseStarts(run);
  await run.decide(DECIDED);
  const seen = clock.ms - MINUTE;
  clock.ms = seen + 14 * MINUTE;
  await look(run);
  assert.equal(run.entry().handedBack, undefined);

  clock.ms = seen + ANSWERED_WAIT_MS;
  await look(run);
  assert.match(run.entry().handedBack ?? "", LATE);
  assert.equal(runStatus(run.entry()), "needs-you");
  clock.ms += 10 * MINUTE;
  await look(run);
  assert.equal(needsYouOf(run), 2);

  run.reviewer.refuseWith(null);
  await look(run);
  assert.equal(run.reviewer.started.length, 2);
  assert.equal(run.entry().handedBack, undefined);
});

test("HEY-466: a re-review that started and ended with no verdict brings the item back after 15 minutes, with its own words", async () => {
  const run = await askedRun();
  await run.decide(DECIDED);
  await endReviewer(run);
  clock.ms += ANSWERED_WAIT_MS;
  refuseStarts(run);
  await look(run);
  assert.match(run.entry().handedBack ?? "", ENDED);
});

test("HEY-466: a pool restarted between the answer and the new review raises nothing", async () => {
  const run = await askedRun();
  await run.decide(DECIDED);
  await endReviewer(run);
  const pool = run.fixture.restart({ codeHost: run.host, reviewer: run.reviewer });
  clock.ms += MINUTE;
  await pool.reviewNewHeads();
  await pool.watchFeedback();
  await settled();
  assert.equal(run.entry().handedBack, undefined);
  assert.equal(needsYouOf(run), 1);
});

test("HEY-466: a session's answer counts as a decision does, even while no re-review can start", async () => {
  const run = await askedRun();
  refuseStarts(run);
  const file = sessionAnswersPath(run.fixture.settings.stateDir);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ answers: [{ key: "NBF-1", ask: "Which reading?", at: 0, result: "The second.", answeredAt: clock.ms }] }));
  clock.ms += MINUTE;
  await look(run);
  assert.equal(run.entry().handedBack, undefined);
});

test("HEY-466: a re-review a worker's reply alone summoned, then not live, leaves the question owed", async () => {
  const run = await askedRun();
  await run.startRereview("I still think the plan's premise is false.");
  assert.equal(run.reviewer.started.length, 2);
  await watch(run);
  assert.equal(run.entry().handedBack, undefined, "a live re-review has the question open");
  refuseStarts(run);
  await endReviewer(run);
  await look(run);
  assert.equal(runStatus(run.entry()), "needs-you");
  assert.doesNotMatch(run.entry().handedBack ?? "", /newer answer/);
});

test("HEY-466: a re-reviewer that repeats the question, which the door drops, brings the item back at once", async () => {
  const run = await askedRun();
  await run.decide(DECIDED);
  const file = join(temporaryDirectory("answered-repeat-"), "verdict.md");
  writeFileSync(file, asking(HEAD, "Reading 1 or reading 2?").body);
  run.reviewer.wrote(run.ref, file);
  await look(run);
  assert.equal(runStatus(run.entry()), "needs-you");
  assert.doesNotMatch(run.entry().handedBack ?? "", /newer answer/);
});

test("HEY-466: a round that ends more than 15 minutes after the decision still gets its 15 minutes, counted from its end", async () => {
  const run = await askedRun();
  refuseStarts(run);
  run.fixture.store.set({ ...run.fixture.store.get(), entries: [{ ...run.entry(), phase: "running", handedBack: undefined }] });
  await record(run, DECIDED);
  await look(run);
  clock.ms += 2 * ANSWERED_WAIT_MS;
  run.endRound();
  clock.ms += 14 * MINUTE;
  await look(run);
  assert.equal(run.entry().handedBack, undefined);
  clock.ms += MINUTE;
  await look(run);
  assert.match(run.entry().handedBack ?? "", LATE);
});

test("HEY-466: a decision that is taken back makes the question owed again, and a later one gets its own 15 minutes", async () => {
  const run = await askedRun();
  refuseStarts(run);
  await run.decide(DECIDED);
  await run.decide(DESCRIPTION);
  await watch(run);
  assert.equal(runStatus(run.entry()), "needs-you");

  clock.ms += 2 * ANSWERED_WAIT_MS;
  await run.decide(DECIDED);
  await watch(run);
  assert.equal(run.entry().handedBack, undefined);
});

test("HEY-466: a stale block under an answered question raises no note, and does once the question is late", async () => {
  const run = await askedRun();
  refuseStarts(run);
  const block = (): void => {
    const entry = run.entry();
    run.fixture.store.set({ ...run.fixture.store.get(), entries: [{ ...entry, pullHeads: { [run.url]: { head: HEAD, approved: false, review: "changes-requested", blockedSince: 0 } }, blockAsked: { [run.url]: HEAD } }] });
  };
  const pull = present(run.host.pullAt(run.url), "the pull request at the run's url");
  pull.reviews = [{ author: REVIEWER_LOGIN, state: "CHANGES_REQUESTED", commit: HEAD, at: 0, body: "Too big." }, ...pull.reviews];
  pull.view = { reviews: [{ author: { login: REVIEWER_LOGIN }, state: "CHANGES_REQUESTED", body: "Too big." }] };
  clock.ms += 31 * MINUTE;
  await record(run, DECIDED);
  block();
  await watch(run);
  assert.equal(run.entry().handedBack, undefined);
  assert.equal(runStatus(run.entry()) === "needs-you", false);

  clock.ms += ANSWERED_WAIT_MS;
  block();
  await watch(run);
  assert.match(run.entry().handedBack ?? "", LATE);
});

/** Dates the door's refused copy of `run`'s reviewer by the fixture's clock, which runs far behind the file system's, so it reads as written before the next start. */
async function dateRefusedCopy(run: AskedRun): Promise<void> {
  utimesSync(present(await run.reviewer.verdictFileOf(run.ref), "the verdict file of the run's reviewer"), clock.ms / 1000, clock.ms / 1000);
}

test("HEY-466: a kept ask whose answered re-review ends with no verdict is still the question", async () => {
  const tracker = trackerWith(DESCRIPTION);
  const run = { ...(await standoffRun({ descriptions: { "NBF-1": DESCRIPTION }, tracker })), tracker };
  run.reply("The limit is wrong: see the plan.");
  await run.pool.reviewNewHeads();
  await run.refuseRereview(`**Review of #1 at \`${HEAD}\`, by reviewer-1: needs a decision (CI run 41)**\n\nWhich limit?\n`);
  await run.reviewer.close(run.ref);
  await look(run);
  assert.ok(run.entry().handedBack?.includes("Which limit?"), run.entry().handedBack);
  await dateRefusedCopy(run);

  clock.ms += MINUTE;
  await run.decide(DECIDED);
  assert.equal(run.reviewer.started.length, 3);
  await watch(run);
  assert.equal(run.entry().handedBack, undefined);
  await endReviewer(run);
  clock.ms += ANSWERED_WAIT_MS;
  refuseStarts(run);
  await look(run);
  assert.match(run.entry().handedBack ?? "", ENDED);
  assert.ok(run.entry().handedBack?.includes("Which limit?"), run.entry().handedBack);

  run.reviewer.refuseWith(null);
  await run.decide(`${DECIDED}\n- And the limit is 400 KB.`);
  assert.equal(run.reviewer.started.length, 4);
  await endReviewer(run);
  clock.ms += ANSWERED_WAIT_MS;
  refuseStarts(run);
  await look(run);
  assert.ok(run.entry().handedBack?.includes("Which limit?"), "a second answered start keeps the ask too");
});

for (const word of ["not convinced", "convinced"] as const) {
  test(`HEY-466: a kept ask whose answered re-review says ${word}, which the door refuses, is not asked again`, async () => {
    const tracker = trackerWith(DESCRIPTION);
    const run = { ...(await standoffRun({ descriptions: { "NBF-1": DESCRIPTION }, tracker })), tracker };
    run.reply("The limit is wrong: see the plan.");
    await run.pool.reviewNewHeads();
    await run.refuseRereview(`**Review of #1 at \`${HEAD}\`, by reviewer-1: needs a decision (CI run 41)**\n\nWhich limit?\n`);
    await run.reviewer.close(run.ref);
    await look(run);
    clock.ms += MINUTE;
    await run.decide(DECIDED);
    await run.refuseRereview(refusedFile(word));
    await run.reviewer.close(run.ref);
    refuseStarts(run);
    clock.ms += ANSWERED_WAIT_MS;
    await look(run);
    assert.doesNotMatch(run.entry().handedBack ?? "", /asks for a decision/);
  });
}

test("HEY-466: a late question whose answer is taken back reads as owed, without the late words", async () => {
  const run = await askedRun();
  refuseStarts(run);
  await run.decide(DECIDED);
  clock.ms += ANSWERED_WAIT_MS;
  await look(run);
  assert.match(run.entry().handedBack ?? "", LATE);
  await record(run, DESCRIPTION);
  await watch(run);
  assert.equal(runStatus(run.entry()), "needs-you");
  assert.doesNotMatch(run.entry().handedBack ?? "", /newer answer/);
});

test("HEY-466: a kept ask that only a worker's reply summons a re-review over is not kept past it", async () => {
  const tracker = trackerWith(DESCRIPTION);
  const run = { ...(await standoffRun({ descriptions: { "NBF-1": DESCRIPTION }, tracker })), tracker };
  run.reply("The limit is wrong: see the plan.");
  await run.pool.reviewNewHeads();
  await run.refuseRereview(`**Review of #1 at \`${HEAD}\`, by reviewer-1: needs a decision (CI run 41)**\n\nWhich limit?\n`);
  await run.reviewer.close(run.ref);
  await look(run);
  await dateRefusedCopy(run);
  clock.ms += MINUTE;
  run.reply("And another thing.", clock.ms / MINUTE);
  await run.pool.reviewNewHeads();
  assert.equal(run.reviewer.started.length, 3);
  await endReviewer(run);
  refuseStarts(run);
  clock.ms += ANSWERED_WAIT_MS;
  await look(run);
  assert.doesNotMatch(run.entry().handedBack ?? "", /asks for a decision/);
});

test("HEY-466: a question over a pull request no run holds is read without one", async () => {
  const run = await standoffRun({ held: false, first: asking(HEAD, "Reading 1 or reading 2?") });
  await run.pool.reviewNewHeads();
  assert.equal(run.entry().handedBack, undefined);
});

const URL = "https://github.com/a11ign/nbl-ui-netbox/pull/1";

/** The question the board reads off a `look` at {@link HEAD}, with `reviews` on the pull request. */
const keptQuestion = (look: Look, reviews: Parameters<typeof decisionAskedOf>[2]["reviews"] = []) =>
  decisionAskedOf({ reviewerMemory: { looks: new Map([[`${URL}@${HEAD}`, look]]) } } as unknown as PoolContext, URL, { head: HEAD, reviews } as Parameters<typeof decisionAskedOf>[2]);

test("HEY-466: a kept ask is timed by when it was kept, or by its look when that was not recorded", () => {
  assert.deepEqual(keptQuestion({ at: 5, body: "", asked: "Q", askedAt: 9 }), { text: "Q", at: 9 });
  assert.deepEqual(keptQuestion({ at: 5, body: "", asked: "Q" }), { text: "Q", at: 5 });
});

test("HEY-466: a kept ask that was answered is the question until a review is posted since the start over it", () => {
  const look: Look = { at: 5, body: "", answeredAsk: { text: "Q", at: 3 } };
  const blocking = { author: REVIEWER_LOGIN, state: "CHANGES_REQUESTED", commit: HEAD, body: "Too big." };
  assert.deepEqual(keptQuestion(look, [{ ...blocking, at: 4 }]), { text: "Q", at: 3 });
  assert.equal(keptQuestion(look, [{ ...blocking, at: 6 }]), null);
});

test("HEY-466: what a look keeps of an answer is read back, and a look that keeps it badly is left out", () => {
  const path = join(temporaryDirectory("answered-memory-"), "reviewers.json");
  const good = { at: 5, body: "", answeredAt: 7, answeredAsk: { text: "Q", at: 3 } };
  const looks = { good, "bad-time": { ...good, answeredAt: "soon" }, "no-ask": { ...good, answeredAsk: null }, "bad-text": { ...good, answeredAsk: { text: 1, at: 3 } }, "bad-at": { ...good, answeredAsk: { text: "Q", at: "x" } } };
  writeFileSync(path, JSON.stringify({ heads: {}, started: [], resumed: [], looks }));
  assert.deepEqual([...readReviewerMemory(path).memory.looks], [["good", good]]);
});

test("HEY-466: one more line under Decisions the reviewer already read is an answer", async () => {
  const tracker = trackerWith(DECIDED);
  const run = { ...(await standoffRun({ first: asking(HEAD, "Reading 1 or reading 2?"), descriptions: { "NBF-1": DECIDED }, tracker })), tracker };
  await run.pool.watchFeedback();
  await settled();
  assert.equal(runStatus(run.entry()), "needs-you");
  refuseStarts(run);
  await run.decide(`${DECIDED}\n- And the limit is 400 KB.`);
  await watch(run);
  assert.equal(run.entry().handedBack, undefined);
});

test("HEY-466: a head with no look, where no first-seen time could be kept, does not wait on a session's answer", async () => {
  const stateDirectory = temporaryDirectory("answered-no-look-");
  const file = sessionAnswersPath(stateDirectory);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ answers: [{ key: "NBF-1", ask: "Which reading?", at: 0, result: "The second.", answeredAt: 9 }] }));
  const entry = { ticket: { key: "NBF-1", description: "" }, outcome: { kind: "ready-pr", prs: [{ repo: "nbl-ui-netbox", url: URL }] } };
  const context = { reviewerMemory: { looks: new Map() }, store: { get: () => ({ entries: [entry] }) }, settings: { stateDir: stateDirectory }, now: () => 10 } as unknown as PoolContext;
  assert.deepEqual(await judgeQuestion(context, { url: URL, head: HEAD, question: { text: "Q", at: 5 }, isLive: false }), { state: "owed" });
});
