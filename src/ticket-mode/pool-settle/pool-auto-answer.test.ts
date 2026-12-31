import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { holdDecisions, releaseDecisions } from "../decisions/decisions-lock.ts";
import { ESCALATION_IDS } from "../decisions/escalation.ts";
import { decisionsOf } from "../decisions/ticket-decisions.ts";
import { answerFixture } from "../pool/fixtures/pool-answer-fixture.ts";
import { herdrName } from "../pool/pool.ts";
import { interventionsView } from "../queue/interventions.ts";
import { logOf } from "../queue/run-log.ts";
import type { AskedPrompt, FixtureBeforeSettle, SourcedEvent } from "./pool-auto-answer.types.ts";
import { poolWorkSettled } from "./pool-settled-fixture.ts";

const QUESTION = "Which repository does this change belong in: atomaut or a11y-witness?";
/** The question as the worker writes it: it names no item of the escalation list, so the board marks it off the list. */
const ASKED = { kind: "needs-human", reason: QUESTION };
const HELD = `Off the escalation list: ${QUESTION}`;
const PARENT = { key: "NBF-0", description: "Epic: every child of this epic lands in agent-org.\n\n**Repository:** agent-org" };
const ON = { autoAnswer: true };
const SURE = JSON.stringify({ answer: "agent-org", confidence: 0.97, sources: ["the parent ticket NBF-0"], never: null });

async function assertReplyParksForPerson(reply: string | Error): Promise<void> {
  const made = await asking(reply);
  assert.equal(made.entry("NBF-1").phase, "finished", String(reply));
  assert.equal(made.entry("NBF-1").outcome?.kind, "needs-human");
  assert.equal(made.prompts().length, 0);
}

async function assertLookupParksWithoutAsking(why: string, beforeSettle: FixtureBeforeSettle): Promise<void> {
  const made = await asking(SURE, { beforeSettle });
  assert.equal(made.asked.length, 0, `${why}: the model is not asked`);
  assert.equal(made.entry("NBF-1").phase, "finished", why);
  assert.deepEqual(made.entry("NBF-1").outcome, { kind: "needs-human", reason: HELD }, `${why}: parked on its own question`);
  assert.equal(made.entry("NBF-1").autoAnswer, undefined, why);
  assert.equal(made.prompts().length, 0, `${why}: the run is sent nothing`);
}

/**
 * A run of NBF-1, with `reply` as the model's, that ends on `outcome` and is let settle.
 * @param reply what the model answers with: text, or an error it throws
 * @param options how the run is set up and how it ends
 * @param options.tickets the tickets' settings, which switch automatic answers on or off
 * @param options.outcome the question the run ends on
 * @param options.beforeSettle what is done to the fixture before the answer settles
 */
async function asking(reply: string | Error, { tickets = ON as Readonly<Record<string, unknown>>, outcome = ASKED as Record<string, unknown>, beforeSettle = (_made: ReturnType<typeof answerFixture>) => {} } = {}) {
  const model = answering(reply);
  const made = answerFixture({ parent: PARENT, tickets, answerer: model.answerer });
  await made.endsOn(outcome, () => beforeSettle(made));
  await settled();
  return { ...made, ...model };
}

/** Let the answer the pool started in the background settle. */
async function settled(): Promise<void> {
  await poolWorkSettled();
}

/** An answerer that answers `reply` and records each prompt and model it was asked with. */
function answering(reply: string | Error) {
  const asked: AskedPrompt[] = [];
  const answerer = async (prompt: string, model: string): Promise<string> => {
    asked.push({ prompt, model });
    if (Error.isError(reply)) throw reply;
    return reply;
  };
  return { asked, answerer };
}

test("A11-438: with the key on, a question the parent ticket settles is answered from it above the threshold, and the run carries on with the parent ticket shown as its source", async () => {
  const made = await asking(SURE);
  const entry = made.entry("NBF-1");
  assert.equal(entry.phase, "running", "the run is not parked: it carries on");
  assert.deepEqual(entry.autoAnswer, { question: HELD, answer: "agent-org", confidence: 0.97, sources: [{ label: "the parent ticket NBF-0", url: "https://linear.app/x/NBF-0" }], at: made.entry("NBF-1").autoAnswer?.at });
  assert.equal(made.asked.length, 1);
  assert.equal(made.asked[0].model, "haiku", "the cheap model by default");
  assert.ok(made.asked[0].prompt.includes("Answer it ONLY if the sources below already settle it"), "a run's own question is put under a run's rules");
  assert.ok(made.asked[0].prompt.includes(PARENT.description) && made.asked[0].prompt.includes(`<source label="the parent ticket NBF-0">`), "the model is given the parent ticket under its label");
  const message = made.prompts().at(-1)?.at(-1) ?? "";
  assert.match(message, /answered your question automatically/);
  assert.ok(message.includes("> agent-org") && message.includes("the parent ticket NBF-0 (https://linear.app/x/NBF-0)"), "the run is sent the answer with its source");
  assert.match(message, /Decisions made without a person/);
  const events = logOf(made.store.get(), "NBF-1");
  assert.equal(events.some((event) => event.kind === "needs-you"), false, "it never went to Needs you");
  assert.deepEqual(events.filter((event) => event.kind === "auto-answered").map((event) => (event as SourcedEvent).sources), [["the parent ticket NBF-0"]]);
});

test("HEY-52: an automatic answer is written into the ticket's Decisions, marked automatic with its sources, before the run is sent it", async () => {
  const made = await asking(SURE);
  const decisions = decisionsOf(made.held.description) ?? "";
  assert.ok(decisions.startsWith("## Decisions (automatic answer, 2026-10-25)"), "written under a heading that says it is automatic");
  assert.ok(decisions.includes(`* **Question:** ${HELD}`) && decisions.includes("* **Answer:** agent-org"));
  assert.ok(decisions.includes("Answered automatically (97% sure). No person has seen it. Sources: the parent ticket NBF-0 (https://linear.app/x/NBF-0)."));
  assert.equal(made.writes.length, 1);
  const before = made.herdr.calls.slice(0, made.writes[0].herdrCallsBefore);
  assert.equal(before.some((arguments_) => arguments_.join(" ").includes("automatically")), false, "the entry is written before the run is sent the answer");
  assert.equal(made.entry("NBF-1").ticket.description, made.held.description, "the run's copy moves with the write");
  const message = made.prompts().at(-1)?.at(-1) ?? "";
  assert.ok(message.includes("`## Decisions (automatic answer, 2026-10-25)`, at https://linear.app/x/NBF-1"), "the run is told where the entry is");
});

test("A11-438: the run's old outcome is not read again once it is answered, and an agent still idle before it takes the answer is not ended for having no outcome", async () => {
  const made = await asking(SURE);
  await made.pool.tick();
  await settled();
  assert.equal(made.asked.length, 1, "the question is not asked twice");
  assert.equal(made.entry("NBF-1").phase, "running", "idle with its old outcome marked stale, it is still running");
  made.status.set(herdrName("NBF-1"), "working");
  await made.pool.tick();
  assert.equal(made.entry("NBF-1").phase, "running");
});

test("A11-438: a question the model answers below the threshold is parked for a person, as today", async () => {
  const made = await asking(JSON.stringify({ answer: "agent-org", confidence: 0.6, sources: ["the parent ticket NBF-0"], never: null }));
  const entry = made.entry("NBF-1");
  assert.equal(entry.phase, "finished");
  assert.equal(entry.workspace, "w1", "parked on its question, as the board parks one");
  assert.deepEqual(entry.outcome, { kind: "needs-human", reason: HELD });
  assert.equal(entry.autoAnswer, undefined);
  assert.equal(made.prompts().length, 0, "the run is sent nothing");
  assert.equal(logOf(made.store.get(), "NBF-1").filter((event) => event.kind === "needs-you").length, 1, "it went to Needs you once");
});

test("A11-438: an answer that cites none of its sources, a reply that cannot be read and a model that fails each park the question for a person", async () => {
  for (const reply of [JSON.stringify({ answer: "agent-org", confidence: 0.99, sources: ["what I remember"], never: null }), "I think agent-org.", new Error("claude exited 1")]) await assertReplyParksForPerson(reply);
});

test("A11-438: with the key off, as by default, nothing is asked and the question is parked for a person", async () => {
  const made = await asking(SURE, { tickets: {} });
  assert.equal(made.asked.length, 0);
  assert.equal(made.entry("NBF-1").phase, "finished");
  assert.equal(made.entry("NBF-1").outcome?.kind, "needs-human");
});

test("A11-438: a question under an item the answerer may not take, such as outward-facing, reaches a person without the model being asked", async () => {
  const made = await asking(SURE, { outcome: { kind: "needs-human", reason: "Post the release note?", escalation: "outward" } });
  assert.equal(made.asked.length, 0);
  assert.equal(made.entry("NBF-1").phase, "finished");
});

test("A11-438: a run that asks the same question again after its automatic answer is parked for a person", async () => {
  const made = await asking(SURE);
  made.status.set(herdrName("NBF-1"), "working");
  await made.pool.tick();
  await made.endsOn(ASKED);
  await settled();
  assert.equal(made.asked.length, 1, "the model is not asked the same question twice");
  assert.equal(made.entry("NBF-1").phase, "finished");
  assert.equal(made.entry("NBF-1").outcome?.kind, "needs-human");
});

test("A11-438: a person overrules an automatic answer through the answer route: it is written in the ticket's Decisions, and the run carries on with the person's answer", async () => {
  const made = await asking(SURE);
  const done = await made.pool.answer("NBF-1", { answer: "a11y-witness: this change is the witness's.", who: "the chairman" });
  assert.deepEqual(done, { written: true, delivered: true });
  assert.ok(decisionsOf(made.held.description)?.includes(`* **Question:** ${HELD}`) && made.held.description.includes("* **Answer:** a11y-witness: this change is the witness's."), "the person's answer is in the ticket's Decisions, under the question the automatic answer answered");
  const message = made.prompts().at(-1)?.at(-1) ?? "";
  assert.match(message, /A person overruled the automatic answer to your question/);
  assert.ok(message.includes("> a11y-witness: this change is the witness's."), "the run is sent the person's answer");
  const entry = made.entry("NBF-1");
  assert.equal(entry.phase, "running", "the run carries on");
  assert.equal(entry.autoAnswer?.overruledAt !== undefined, true, "the card says it was overruled");
  await assert.rejects(made.pool.answer("NBF-1", { answer: "atomaut after all." }), /not waiting on a person/, "an answer overrules once: a second needs a new question");
});

test("A11-438: the day's tally counts the automatic answer and a person's answer apart, and neither as a person-intervention", async () => {
  const made = await asking(SURE);
  await made.pool.answer("NBF-1", { answer: "a11y-witness.", who: "the chairman" });
  const today = interventionsView(made.store.get(), made.entry("NBF-1").autoAnswer?.at ?? 0).days.at(-1);
  assert.deepEqual({ autoAnswers: today?.autoAnswers, personAnswers: today?.personAnswers, total: today?.total }, { autoAnswers: 1, personAnswers: 1, total: 0 });
});

test("A11-438: once a person answers a later question of the run, its automatic answer stands and an answer while the run goes on is refused as before", async () => {
  const made = await asking(SURE);
  made.status.set(herdrName("NBF-1"), "working");
  await made.pool.tick();
  await made.endsOn({ kind: "needs-human", reason: "Name the new setting?", escalation: "outward" });
  await settled();
  assert.equal(made.entry("NBF-1").phase, "finished", "a new question, parked for a person");
  await made.pool.answer("NBF-1", { answer: "Call it autoAnswer.", who: "the chairman" });
  assert.ok(made.held.description.includes("Name the new setting?"), "the ordinary answer answers the new question");
  assert.notEqual(made.entry("NBF-1").autoAnswer?.closedAt, undefined, "the automatic answer is closed, not overruled");
  assert.equal(made.entry("NBF-1").autoAnswer?.overruledAt, undefined);
  made.status.set(herdrName("NBF-1"), "working");
  await made.pool.tick();
  await assert.rejects(made.pool.answer("NBF-1", { answer: "a11y-witness." }), /not waiting on a person/, "nothing is left to overrule");
});

test("A11-438: an overrule herdr will not take to the run is still recorded as the person's, with the answer in the ticket", async () => {
  const made = await asking(SURE);
  made.control.refuseMessage = "agent_blocked";
  await assert.rejects(made.pool.answer("NBF-1", { answer: "a11y-witness.", who: "the chairman" }), /answer is in the ticket/);
  assert.ok(made.held.description.includes("* **Answer:** a11y-witness."));
  assert.notEqual(made.entry("NBF-1").autoAnswer?.overruledAt, undefined, "the card says it was overruled");
});

test("A11-438: a ticket or parent the tracker cannot give fresh, or has no longer, parks the question for a person without the model being asked, never answered from the run's older copy", async () => {
  const cases: readonly [string, FixtureBeforeSettle][] = [
    ["the ticket's read fails", (made) => made.control.refuseReadsOf("NBF-1")],
    ["the parent's read fails", (made) => made.control.refuseReadsOf("NBF-0")],
    ["the parent is gone", (made) => made.control.loseTicket("NBF-0")],
  ];
  for (const [why, beforeSettle] of cases) await assertLookupParksWithoutAsking(why, beforeSettle);
});

test("A11-438: an attached file that is there and cannot be read parks the question, without the model being asked", async () => {
  const made = await asking(SURE, { beforeSettle: (fixture) => mkdirSync(join(fixture.dir, "attachment-2-plan.md")) });
  assert.equal(made.asked.length, 0, "the model is not asked from part of the sources");
  assert.equal(made.entry("NBF-1").phase, "finished");
  assert.equal(made.entry("NBF-1").outcome?.kind, "needs-human");
});

/**
 * A question the board parks without asking: the model is not asked, nothing is written and the run is sent nothing.
 * @param outcome the question the run ends on
 */
async function assertBarredUnasked(outcome: Record<string, unknown>): Promise<void> {
  const made = await asking(SURE, { outcome });
  const why = JSON.stringify(outcome);
  assert.equal(made.asked.length, 0, why);
  assert.equal(made.entry("NBF-1").phase, "finished", why);
  assert.equal(made.writes.length, 0, why);
  assert.equal(made.prompts().length, 0, why);
}

test("HEY-52: a question under any item of the escalation list is parked with the model never asked", async () => {
  for (const escalation of ESCALATION_IDS) await assertBarredUnasked({ kind: "needs-human", reason: "Which name?", escalation });
});

test("HEY-52: a question with a word of the never list is parked with the model never asked", async () => {
  await assertBarredUnasked({ kind: "needs-human", reason: "May I delete the old results?" });
});

test("HEY-52: an answer the never list bars, or a reply with no `never` or an item in it, is parked and written nowhere", async () => {
  const replies = [{ answer: "Publish it to the registry.", never: null }, { answer: "agent-org", never: "outward" }, { answer: "agent-org" }];
  for (const reply of replies) await assertAnswerParks(reply);
});

/**
 * A reply the board parks: the model is asked, and nothing is written or sent.
 * @param reply the reply's answer and `never`
 */
async function assertAnswerParks(reply: Readonly<Record<string, unknown>>): Promise<void> {
  const made = await asking(JSON.stringify({ confidence: 0.99, sources: ["the parent ticket NBF-0"], ...reply }));
  const why = JSON.stringify(reply);
  assert.equal(made.asked.length, 1, why);
  assert.equal(made.entry("NBF-1").phase, "finished", why);
  assert.equal(made.writes.length, 0, why);
  assert.equal(made.prompts().length, 0, why);
}

test("HEY-52: a question that quotes a line of the ticket's own Decisions is parked with the model never asked", async () => {
  const decision = "The toast stays on screen until it is dismissed";
  const made = await asking(SURE, {
    outcome: { kind: "needs-human", reason: `Should I depart from this: ${decision}?` },
    beforeSettle: ({ held }) => Object.assign(held, { description: `Fix the toast.\n\n## Decisions (Ann, 2026-10-20)\n\n* **Decision:** ${decision}\n` }),
  });
  assert.equal(made.asked.length, 0);
  assert.equal(made.entry("NBF-1").phase, "finished");
});

test("HEY-52: an entry the tracker will not write parks the question and sends the run nothing", async () => {
  const made = await asking(SURE, { beforeSettle: ({ control }) => Object.assign(control, { refuseWrite: "Linear timed out" }) });
  assert.equal(made.entry("NBF-1").phase, "finished");
  assert.deepEqual(made.entry("NBF-1").outcome, { kind: "needs-human", reason: HELD });
  assert.equal(made.entry("NBF-1").autoAnswer, undefined);
  assert.equal(made.prompts().length, 0);
});

/**
 * {@link asking}, releasing the hold on `key`'s Decisions afterwards.
 * @param key the ticket whose Decisions are held
 */
async function askingThenReleasing(key: string): ReturnType<typeof asking> {
  try {
    return await asking(SURE);
  } finally {
    releaseDecisions(key);
  }
}

test("HEY-52: a ticket whose Decisions another write holds parks the question, with nothing written", async () => {
  assert.equal(holdDecisions("NBF-1"), true);
  const made = await askingThenReleasing("NBF-1");
  assert.equal(made.entry("NBF-1").phase, "finished");
  assert.equal(made.writes.length, 0);
});

test("HEY-52: an answer herdr will not take parks the question; the entry stays, and the person's answer is written after it", async () => {
  const made = await asking(SURE, { beforeSettle: ({ control }) => Object.assign(control, { refuseMessage: "agent_blocked" }) });
  assert.equal(made.entry("NBF-1").phase, "finished");
  assert.equal(made.entry("NBF-1").autoAnswer, undefined);
  Object.assign(made.control, { refuseMessage: null });
  await made.pool.answer("NBF-1", { answer: "a11y-witness.", who: "the chairman" });
  const { description } = made.held;
  assert.match(description, /\(automatic answer,[\s\S]*\(the chairman,/);
});

test("HEY-52: a tracker that cannot edit a ticket's text parks the question and sends the run nothing", async () => {
  const model = answering(SURE);
  const made = answerFixture({ parent: PARENT, tickets: ON, answerer: model.answerer, withoutUpdate: true });
  await made.endsOn(ASKED);
  await settled();
  assert.equal(made.entry("NBF-1").phase, "finished");
  assert.equal(made.prompts().length, 0);
});

test("HEY-52: a later automatic answer that cannot be sent neither closes nor overrules the earlier one", async () => {
  const made = await asking(SURE);
  made.status.set(herdrName("NBF-1"), "working");
  await made.pool.tick();
  Object.assign(made.control, { refuseMessage: "agent_blocked" });
  await made.endsOn({ kind: "needs-human", reason: "Which folder holds the toast?" });
  await settled();
  assert.equal(made.asked.length, 2);
  assert.equal(made.entry("NBF-1").autoAnswer?.closedAt, undefined);
  assert.equal(made.entry("NBF-1").autoAnswer?.overruledAt, undefined);
});
