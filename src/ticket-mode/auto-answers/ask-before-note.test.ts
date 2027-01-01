/** module: HEY-52 -- a reviewer's `needs a decision` is answered with its own Reading 2 before it becomes a Needs-you card, and every other case raises the card as before */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { decisionRoute } from "../decisions/decision-route.ts";
import { decisionVerdictNote, isDecisionVerdictNote } from "../decisions/decision-verdict.ts";
import { decisionsOf } from "../decisions/ticket-decisions.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { clock, HEAD, MINUTE, PLANNER, refusedFile, settled, standoffRun, trackerWith } from "../pool/standoff/pool-standoff-fixture.ts";
import { until, untilOnly } from "../pool-settle/pool-settled-fixture.ts";
import { interventionsView } from "../queue/interventions.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { ticketReadOf } from "../ticket-source/ticket-read.ts";
import type { Change, Run, Setup } from "./ask-before-note.test.types.ts";
import { askBeforeNote } from "./ask-before-note.ts";

const DECISION = "Code-host contract 5.8 becomes 5.9, for the two optional callbacks.";
const PLAN = `# Plan\n\n## Decisions made without a person\n\n- Technical: ${DECISION} They are additive.\n- Technical: the rule narrows only outages of the code host, and nothing else.\n`;
const READING_2 = "record that another ticket already took 5.9, so this one goes from 5.9 to 5.10 for these optional callbacks.";
const PROBE = "the rule narrows only outages of the code host, and nothing else";
const DESCRIPTION = "## Why\n\nScore it.\n\n## Acceptance\n\nA test plays an outage.";

const verdict = ({ decision = DECISION, reading2 = READING_2, recommendation = "I recommend Reading 2 because the base already declares 5.9." } = {}): string =>
  [`**Review of #1 at \`${HEAD}\`, by reviewer-1: needs a decision.**`, "", `The plan decision is: “${decision}” The pull request departs from it.`, "",
    "Reading 1 (hold the plan): make the change the plan names.", `Reading 2 (accept the departure): ${reading2}`, recommendation, ""].join("\n");

const reply = (over: Record<string, unknown> = {}): string => JSON.stringify({ answer: "yes", confidence: 0.97, sources: ["the reviewer's verdict"], never: null, ...over });

/**
 * A finished run whose pull request's reviewer asks for a decision, over a tracker that holds its ticket, with the switch on and `answer` as the model's reply.
 *
 * @param setup what differs from the run as it is above
 * @param setup.body the verdict
 * @param setup.answer the model's reply
 * @param setup.description the ticket
 * @param setup.tickets the settings
 * @param setup.hold what the reply waits on
 */
async function asked({ body = verdict(), answer = reply(), description = DESCRIPTION, tickets = {}, hold }: Setup = {}): Promise<Run> {
  const tracker = trackerWith(description);
  const made = await standoffRun({ plan: PLAN, first: { state: "COMMENTED", body }, descriptions: { "NBF-1": description }, tracker, tickets: { ...PLANNER, autoAnswerReviews: true, ...tickets } });
  const prompts: string[] = [];
  const answerer = async (prompt: string): Promise<string> => {
    prompts.push(prompt);
    await hold?.();
    return answer;
  };
  made.fixture.store.set({ ...made.fixture.store.get(), entries: [{ ...made.entry(), briefedAgainst: ticketReadOf({ description }, 0) }] });
  const pool = made.fixture.restart({ codeHost: made.host, reviewer: made.reviewer, answerer });
  await pool.reviewNewHeads();
  const written = async (): Promise<string> => {
    const ticket = await tracker.read("NBF-1");
    return present(ticket, "the ticket NBF-1 read from the tracker").description;
  };
  const askedAndOtherwiseSettled = async (): Promise<void> => {
    await until(() => prompts.length > 0, "the ask of the model");
    await untilOnly(pool, "the automatic answer to its review");
  };
  const watch = async (): Promise<void> => {
    await pool.watchFeedback();
    await (hold === undefined ? finished() : askedAndOtherwiseSettled());
  };
  return { ...made, pool, tracker, prompts, written, watch };
}

/** The ask the pool started reads the ticket, the pull request and the sources before it ends. */
async function finished(): Promise<void> {
  await settled();
}

const hasCard = (run: Run): boolean => isDecisionVerdictNote(run.entry().handedBack);
const tally = (run: Run) => present(interventionsView(run.fixture.store.get(), clock.ms).days.at(-1), "the last day in the interventions view");

for (const [which, decision, reading2] of [["a contract number another ticket took", DECISION, READING_2], ["a rule narrowed by a probe", PROBE, "record that the probe shows the host's outages also reach the other reads, so the rule covers them too."]] as const) {
  test(`HEY-52: ${which} is answered as the reviewer recommends, with no card, in the reviewer's own words`, async () => {
    const run = await asked({ body: verdict({ decision, reading2 }) });
    await run.watch();

    assert.equal(hasCard(run), false, run.entry().handedBack);
    const description = await run.written();
    assert.ok(description.includes("## Decisions (automatic answer, "), description);
    assert.ok(present(decisionsOf(description), "the decisions written in the description").includes(`**Decision:** ${reading2}`), description);
    assert.ok(description.includes(`${run.url} at \`${HEAD}\``), "the entry names the pull request and its head");
    assert.ok(description.includes("(97% sure). No person has seen it. Sources: the reviewer's verdict"), description);
    assert.deepEqual(run.entry().autoAnswer?.pull, { url: run.url, head: HEAD });
    assert.equal(run.entry().autoAnswer?.answer, reading2);
    assert.equal(tally(run).autoAnswers, 1);
    assert.equal(tally(run).personAnswers, 0, "the board's own entry is not a person's answer");
    assert.equal(run.prompts.length, 1);
    assert.ok(run.prompts[0].includes("A test plays an outage."), "the ticket is a source");
    assert.ok(run.prompts[0].includes("Closes NBF-1"), "so is the pull request's description");
  });
}

for (const label of ["the pull request's description", "the ticket NBF-1"]) {
  test(`HEY-663: a yes that cites only ${label} is not answered, so the card is raised and nothing is written`, async () => {
    const run = await asked({ answer: reply({ sources: [label] }) });
    await run.watch();

    assert.equal(hasCard(run), true);
    assert.equal(await run.written(), DESCRIPTION);
    assert.equal(run.entry().autoAnswer, undefined);
  });
}

test("HEY-663: a yes that cites the reviewer's verdict beside the description is answered", async () => {
  const run = await asked({ answer: reply({ sources: ["the pull request's description", "the reviewer's verdict"] }) });
  await run.watch();

  assert.equal(hasCard(run), false, run.entry().handedBack);
  assert.equal(run.entry().autoAnswer?.answer, READING_2);
});

test("HEY-52: the entry has the head reviewed again with it, starts no worker round, and counts none of the run's rounds", async () => {
  const run = await asked();
  await run.watch();
  clock.ms += MINUTE;
  await run.pool.refreshTracker();
  await finished();
  await run.pool.reviewNewHeads();

  assert.equal(run.entry().phase, "finished");
  assert.equal(run.entry().rounds, 0);
  assert.equal(run.reviewer.started.length, 2);
  assert.ok(run.reviewer.briefs.at(-1)?.decisions?.includes(READING_2), "the re-review is told the entry");
  assert.ok(run.reviewer.briefs.at(-1)?.rereview?.decisions?.some(({ text }) => text.includes(READING_2)), "and that it is what answers the review");
});

test("HEY-52: the card for that verdict is held only until a re-review has looked at the head, and a reviewer that still asks reaches a person", async () => {
  const run = await asked();
  await run.watch();
  assert.equal(hasCard(run), false, "held while no re-review has looked");

  clock.ms += MINUTE;
  await run.pool.reviewNewHeads();
  assert.equal(run.reviewer.started.length, 2, "the re-review");
  const file = join(temporaryDirectory("asked-again-"), "verdict.md");
  writeFileSync(file, verdict());
  run.reviewer.wrote(run.ref, file);
  clock.ms += 10 * MINUTE;
  await run.pool.reviewNewHeads();
  await run.pool.reviewNewHeads();
  await run.watch();
  assert.equal(hasCard(run), true, "the reviewer asks the same again");
  assert.equal(run.prompts.length, 1, "and the model is not asked twice about one head");
});

test("HEY-52: with no re-review within an hour, the card is raised", async () => {
  const run = await asked();
  Object.assign(run.reviewer, { start: async () => ({ refusal: "herdr would not open a pane", tookOver: null }) });
  await run.watch();
  clock.ms += 59 * MINUTE;
  await run.watch();
  assert.equal(hasCard(run), false);
  clock.ms += 2 * MINUTE;
  await run.watch();
  assert.equal(hasCard(run), true);
});

test("HEY-466: a question that is late is not held back for an answerer, since a person answered it", () => {
  const url = "https://github.com/a11ign/nbl-ui-netbox/pull/1";
  const context = { settings: { autoAnswer: { reviews: true } }, now: () => MINUTE, reviewerMemory: { looks: new Map() } } as unknown as PoolContext;
  const entry = { outcome: { kind: "ready-pr", prs: [{ repo: "nbl-ui-netbox", url }] }, autoAnswer: { pull: { url, head: HEAD }, at: 0 } } as unknown as Entry;
  const keptOf = (part: object) => askBeforeNote(context, entry, { reads: new Map([[url, { head: HEAD, decision: "Q", ...part }]]) as unknown as PoolContext["pullReads"], again: () => {} }).get(url)?.decision;
  assert.equal(keptOf({}), undefined, "held while no re-review has looked at the answer");
  assert.equal(keptOf({ late: "unstarted" }), "Q");
});

for (const [which, record] of [["a question of its own", {}], ["another pull request's reviewer", { pull: { url: "other", head: "h" } }]] as const) {
  test(`HEY-52: a run whose record holds an automatic answer to ${which} keeps it, and is not asked again`, async () => {
    const run = await asked();
    const autoAnswer = { question: "q", answer: "a", confidence: 0.95, sources: [], at: 0, ...record };
    run.fixture.store.set({ ...run.fixture.store.get(), entries: [{ ...run.entry(), autoAnswer }] });
    await run.watch();
    assert.equal(run.prompts.length, 0);
    assert.equal(hasCard(run), true);
  });
}

test("HEY-52: an automatic answer is still held after a restart, from the run's record", async () => {
  const run = await asked();
  await run.watch();
  const restarted = run.fixture.restart({ codeHost: run.host, reviewer: run.reviewer });
  await restarted.reviewNewHeads();
  const entry = run.entry();
  run.fixture.store.set({ ...run.fixture.store.get(), entries: [{ ...entry, ticket: { ...entry.ticket, description: DESCRIPTION } }] });
  await restarted.watchFeedback();
  await finished();
  assert.equal(hasCard(run), false, run.entry().handedBack);
});

/** Each thing that keeps a question for a person before the model is asked. */
const NOT_ASKED: readonly (readonly [string, Setup])[] = [
  ["the switch is off", { tickets: { autoAnswerReviews: false } }],
  ["the reviewer recommends Reading 1", { body: verdict({ recommendation: "I recommend Reading 1: the plan can be met." }) }],
  ["the reviewer recommends none", { body: verdict({ recommendation: "Either reading is fine." }) }],
  ["the recommendation has a condition", { body: verdict({ recommendation: "I recommend Reading 2 if the session reads that lane; otherwise Reading 1." }) }],
  ["what it quotes of the plan is too short to name a decision", { body: verdict({ decision: "two optional callbacks" }) }],
  ["it quotes no line of the plan", { body: verdict({ decision: "Every callback is a required member of the contract." }) }],
  ["it quotes a line of the ticket's Decisions", { description: `${DESCRIPTION}\n\n## Decisions (Owner, 2026-12-26)\n\n* **Decision:** ${DECISION}` }],
  ["a longer line of the ticket's Decisions holds the plan decision", { description: `${DESCRIPTION}\n\n## Decisions (Owner, 2026-12-26)\n\n* **Decision:** as before, ${DECISION.replace(/\.$/, "")} and nothing more` }],
  ["Reading 2 is about something never answered", { body: verdict({ reading2: "record that the branch is deleted before the change." }) }],
  ["this head has had an automatic answer", { description: `${DESCRIPTION}\n\n## Decisions (automatic answer, 2026-12-26)\n\n* **Decision:** yes. https://github.com/a11ign/nbl-ui-netbox/pull/1 at \`${HEAD}\`` }],
  ["this decision has had an automatic answer", { description: `${DESCRIPTION}\n\n## Decisions (automatic answer, 2026-12-26)\n\n* **Decision:** yes, from the plan decision "${DECISION}"` }],
];

for (const [why, setup] of NOT_ASKED) {
  test(`HEY-52: when ${why}, the model is not asked and the card is raised as before`, async () => {
    const run = await asked(setup);
    await run.watch();
    await run.watch();
    assert.equal(run.prompts.length, 0);
    assert.equal(hasCard(run), true, run.entry().handedBack);
    assert.equal(run.entry().autoAnswer, undefined);
  });
}

/** Each state of a run that the answerer leaves alone. */
const QUIET: readonly (readonly [string, Partial<Entry>])[] = [
  ["has an open stand-off", { standoff: { url: "u", head: HEAD, reasons: "r", reply: null, stage: "planner" } as Entry["standoff"] }],
  ["is in a cap round", { capRound: {} as Entry["capRound"] }],
  ["is in a wait cycle's round", { cycleRound: {} as Entry["cycleRound"] }],
  ["is a talk session", { talk: true }],
  ["is a batch's", { batch: "B1" }],
  ["has a settled ticket", { trackerState: "completed" }],
];

for (const [why, change] of QUIET) {
  test(`HEY-52: a run that ${why} is not answered for`, async () => {
    const run = await asked();
    run.fixture.store.set({ ...run.fixture.store.get(), entries: [{ ...run.entry(), ...change }] });
    await run.watch();
    assert.equal(run.prompts.length, 0);
  });
}

test("HEY-52: a run whose card already asks the verdict is not asked about it again", async () => {
  const run = await asked();
  run.fixture.store.set({ ...run.fixture.store.get(), entries: [{ ...run.entry(), handedBack: decisionVerdictNote(run.url, HEAD, verdict()) }] });
  await run.watch();
  assert.equal(run.prompts.length, 0);
  assert.equal(hasCard(run), true, run.entry().handedBack);
});

test("HEY-52: a verdict the door refused over a block is not answered for", async () => {
  const tracker = trackerWith(DESCRIPTION);
  const run = await standoffRun({ plan: PLAN, descriptions: { "NBF-1": DESCRIPTION }, tracker, tickets: { ...PLANNER, autoAnswerReviews: true } });
  await run.startRereview("The number is taken, see the description.");
  await run.refuseRereview(refusedFile("needs a decision", verdict().split("\n").slice(2).join("\n")));
  await run.pool.watchFeedback();
  await finished();
  assert.equal(isDecisionVerdictNote(run.entry().handedBack), true, run.entry().handedBack);
  assert.equal(run.entry().autoAnswer, undefined);
});

/** Each reply of the model that parks the question. */
const PARKED: readonly (readonly [string, string])[] = [
  ["says no", reply({ answer: "no" })],
  ["is under the threshold", reply({ confidence: 0.5 })],
  ["says it is never answered", reply({ never: "contradicts" })],
  ["cannot be read", "I think so."],
];

for (const [why, answer] of PARKED) {
  test(`HEY-52: a reply that ${why} raises the card at once, and nothing is written`, async () => {
    const run = await asked({ answer });
    await run.watch();
    assert.equal(run.prompts.length, 1);
    assert.equal(hasCard(run), true, run.entry().handedBack);
    assert.equal(await run.written(), DESCRIPTION);
    await run.watch();
    assert.equal(run.prompts.length, 1, "and it is not asked again");
  });
}

test("HEY-52: no card while the model is asked, one after two minutes, and a later answer is dropped", async () => {
  const { promise: gate, resolve: release }: PromiseWithResolvers<void> = Promise.withResolvers();
  const run = await asked({ hold: () => gate });
  await run.watch();
  assert.ok(run.pool.workNames().includes("NBF-1: the automatic answer to its review"), run.pool.workNames().join("; "));
  assert.equal(hasCard(run), false, "while asked");
  clock.ms += MINUTE;
  await run.watch();
  assert.equal(hasCard(run), false, "still within two minutes");
  clock.ms += MINUTE;
  await run.watch();
  assert.equal(hasCard(run), true, "two minutes are up");

  release();
  await finished();
  assert.equal(await run.written(), DESCRIPTION);
  assert.equal(run.entry().autoAnswer, undefined);
});

/** What may happen while the model is asked that drops its answer. */
const MOVED: readonly (readonly [string, Change])[] = [
  ["a person decided something", async (run) => { await run.tracker.updateTicketText("NBF-1", { description: `${DESCRIPTION}\n\n## Decisions (Dana, 2026-12-26)\n\n* **Decision:** Hold the plan.` }); }],
  ["the run ran and finished again", async ({ fixture, entry }) => { fixture.store.set({ ...fixture.store.get(), entries: [{ ...entry(), finishedAt: 99 }] }); }],
  ["the reviewer's verdict at the head was replaced", async ({ host, url, pool }) => { Object.assign(present(host.pullAt(url), "the pull request at the url").reviews[0], { body: verdict({ reading2: "record something else." }) }); await pool.reviewNewHeads(); }],
  ["the run started again", async ({ fixture, entry }) => { fixture.store.set({ ...fixture.store.get(), entries: [{ ...entry(), phase: "running" }] }); }],
  ["the head moved", async ({ host, url, pool }) => { Object.assign(present(host.pullAt(url), "the pull request at the url"), { head: "h2" }); await pool.reviewNewHeads(); }],
  ["the ticket could not be written", async ({ tracker }) => void Object.assign(tracker, { updateTicketText: async () => { throw new Error("tracker down"); } })],
];

for (const [why, change] of MOVED) {
  test(`HEY-52: when ${why} while the model is asked, no answer is recorded`, async () => {
    const { promise: gate, resolve: release }: PromiseWithResolvers<void> = Promise.withResolvers();
    const run = await asked({ hold: () => gate });
    await run.watch();
    await change(run);
    release();
    await finished();
    assert.equal(run.entry().autoAnswer, undefined);
    const description = await run.written();
    assert.ok(!description.includes("automatic answer"));
  });
}

/** A person's decision `text` on the ticket of `run`, then the board's read of it. */
async function decides(run: Run, text: string): Promise<void> {
  clock.ms += MINUTE;
  const [status] = await decisionRoute({ source: run.tracker, now: () => clock.ms }, "NBF-1", { text });
  assert.equal(status, 200);
  await run.pool.refreshTracker();
  await finished();
}

test("HEY-52: a person overrules an automatic answer with a decision, and the board starts the round that applies it", async () => {
  const run = await asked();
  await run.watch();
  await decides(run, "Overrules the automatic answer: keep the number the plan names.");
  assert.equal(run.entry().autoAnswer?.overruledAt, clock.ms);
  assert.equal(run.entry().phase, "queued");
});

test("HEY-52: any other later decision of a person starts the round too, and does not mark the answer overruled", async () => {
  const run = await asked();
  await run.watch();
  await decides(run, "Keep the number the plan names.");
  assert.equal(run.entry().autoAnswer?.overruledAt, undefined);
  assert.equal(run.entry().phase, "queued");
});

test("HEY-52: a person's decision on a run whose card asks the reviewer's question counts as their answer, once", async () => {
  const run = await asked({ tickets: { autoAnswerReviews: false } });
  await run.watch();
  assert.equal(hasCard(run), true);
  await decides(run, "Accept the departure.");
  await run.pool.refreshTracker();
  await run.watch();
  assert.equal(tally(run).personAnswers, 1);
});

test("HEY-52: a decision on a run with no reviewer's question counts as nobody's answer", async () => {
  const run = await asked({ tickets: { autoAnswerReviews: false } });
  await decides(run, "Accept the departure.");
  assert.equal(tally(run).personAnswers, 0);
});

test("HEY-52: the answer route does not overrule an answer to a reviewer, in a later round that asked nothing", async () => {
  const run = await asked();
  await run.watch();
  run.fixture.store.set({ ...run.fixture.store.get(), entries: [{ ...run.entry(), phase: "running" }] });
  await assert.rejects(run.pool.answer("NBF-1", { answer: "Hold the plan." }), /not waiting on a person/);
  assert.equal(run.entry().autoAnswer?.overruledAt, undefined);
});

test("HEY-52: the model is asked over the decision, Reading 2, the verdict and the description, and the run's record says what it answered", async () => {
  const run = await asked();
  await run.watch();
  const [prompt] = run.prompts;
  assert.ok(prompt.includes("by judging the evidence in the sources"), "the rules of a reviewer's ask");
  for (const runOnly of ["ONLY if the sources below already settle it", "do not decide anything the sources leave open"]) assert.ok(!prompt.includes(runOnly), runOnly);
  for (const part of [`The plan decision: "Code-host contract 5.8`, `recommends recording: ${READING_2}`, "needs a decision", "ONLY if the evidence", "the pull request's description", present(DESCRIPTION.split("\n").at(-1), "the last line of the description")]) assert.ok(prompt.includes(part), part);
  const { question, confidence, pull } = present(run.entry().autoAnswer, "the auto answer of the run entry");
  assert.deepEqual([question.startsWith(`Departure from the plan decision "Code-host`), confidence, pull], [true, 0.97, { url: run.url, head: HEAD }]);
});
