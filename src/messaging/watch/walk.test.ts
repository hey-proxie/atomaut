// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: prepareContext -- the orders port, the readers and the GitHub writer are injected fixtures and nothing here calls it; `listen.ts` only carries it in through the `converse.ts` import (#3581)
// @ts-check

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";

import { createAnswers } from "../answers.ts";
import { actionData, createInbound } from "../inbound.ts";
import { createForwarder } from "../listen-program.ts";
import { createLedger, readLedgerLines } from "../ledger/ledger.ts";
import { walkPosition } from "./walk.ts";
import type { HarnessOptions, OutgoingMessage, SentMessage } from "./walk.types.ts";
import { NEEDS_CHAIRMAN, parseSteps, readWalk, requestEvent } from "../sources/requests.ts";
import { runWatch } from "../watch-program.ts";
import { briefSource } from "../brief-source.test.support.ts";

const CHAIRMAN = Object.freeze({ userId: 4242, chatId: 4242 });
const REPO = "a11ign/a11ign";
const ROW = 3601;
const KEY = `request:${REPO}#${ROW}`;
const FIRST_REF = "701";
const FIRST_UPDATE = 1;

/** The last line shows the route: the hand steps are refused without it. */
const BRIEF_HEAD = [
  "**Brief for the chairman**",
  "What is happening: worker-6 is off and the lab cannot use it.",
  "Ask: switch worker-6 on and plug its cable in.",
  "Only you because: it is a power button in a room.",
  "Checked: it was off at the last poll.",
  "How long: two minutes.",
  "Unblocks: worker-6 is serving on its address again",
  "Not the chairman's Claude session because: it is a machine, not a session.",
  "Ansible tried: patch.yml -l worker-6, failed: https://github.com/a11ign/agent-org/issues/4405#issuecomment-1",
];
const THREE_STEPS = [
  "Steps:",
  "1. Press the power button on worker-6.",
  "   Verify: {{unit:worker-6.state}} is active",
  "2. Plug the cable into the blue port.",
  "3. Wait for the light to go green.",
  "   Verify: {{fleet.workers-up}} contains worker-6",
];
const BRIEF = [...BRIEF_HEAD, ...THREE_STEPS].join("\n");

const scratch = mkdtempSync(join(tmpdir(), "messaging-walk-"));
after(() => rmSync(scratch, { recursive: true, force: true }));
const ledgerNumbers = { next: 0 };

/**
 * The listener as it stands: a ledger, a provider that records what the chairman would have received, the real inbound, answers and forwarder. The first message is sent by the REAL watcher over a
 * fixture reader, so it is the message the chairman gets. `restart()` is a new process over the same ledger file; `failSendOnce()` makes the provider's next send throw.
 *
 * @param [options] `readers: null` builds a listener with none, as one that could not read would be
 * @param options.body the string
 * @param options.readers the readers
 */
async function harness({ body = BRIEF, readers }: HarnessOptions = {}) {
  ledgerNumbers.next += 1;
  const path = join(scratch, `ledger-${ledgerNumbers.next}.jsonl`);
  let at = Date.parse("2026-10-05T10:00:00Z");
  const now = () => at += 1000;
  const fixture = fixtureReaders();
  const github = fixtureGithub(body);
  const sent: SentMessage[] = [];
  let refs = Number(FIRST_REF) - 1;
  let isFailing = false;
  const provider = {
    id: "fake", capabilities: { silent: true, buttons: true, replies: true, conversation: true, maxText: 4096 },
    async send(message: OutgoingMessage) {
      if (isFailing) { isFailing = false; throw new Error("telegram is down"); }
      refs += 1;
      sent.push({ messageRef: String(refs), text: message.text, actions: message.actions });
      return { messageRef: String(refs), silent: false };
    },
  };
  const orders: string[] = [];
  const cleared: string[] = [];
  const conversation: string[] = [];
  const ledger = () => createLedger({ path, now });
  const send = (message: any) => provider.send(message);
  const build = () => {
    const answers = createAnswers({
      ledger: ledger(), github, chairman: CHAIRMAN, answerLabel: "answer:ceo", now, readers: readers === null ? undefined : (readers ?? fixture.readers),
      orders: { liaison: async ({ text }) => { orders.push(text); return { queued: true, say: "queued", handoff: "h-1", taker: null, told: null }; } },
    });
    return {
      inbound: createInbound({ ledger: ledger(), chairman: CHAIRMAN }),
      forward: createForwarder({ answers, send, converse: (accepted) => { conversation.push(String(accepted.text)); }, log: () => {}, clearKeyboard: async (ref) => { cleared.push(ref); } }),
    };
  };
  let listener = build();
  const reader = {
    async issuesLabelled() { return [row(body)]; },
    async issueComments() { return row(body).comments; },
  };
  await runWatch({ milestonesPath: null, failureLogPath: null, github: reader, provider, ledger: ledger(), now, repo: REPO, summary: null, sources: [briefSource(REPO, () => [row(body)])] });
  return {
    path, sent, orders, cleared, conversation, facts: fixture.facts, github,
    lines: () => readLedgerLines(path),
    walkLines: () => readLedgerLines(path).filter((line) => line.direction === "walk"),
    confirmed: () => readLedgerLines(path).filter((line) => line.direction === "walk" && line.event === "confirmed").map((line) => line.step),
    restart() { listener = build(); },
    failSendOnce() { isFailing = true; },
    async pressButton(name: string, messageId: number, id: number) {
      const handled = listener.inbound.handle(press(id, actionData(name), messageId));
      assert.equal(handled.action, "forward", `the press was not forwarded: ${JSON.stringify(handled)}`);
      await listener.forward(handled.accepted);
    },
    async say(id: number, text: string, replyTo: number) {
      const update = { update_id: id, message: { message_id: 900 + id, from: { id: CHAIRMAN.userId }, chat: { id: CHAIRMAN.chatId, type: "private" }, text, reply_to_message: { message_id: replyTo } } };
      const handled = listener.inbound.handle(update);
      assert.equal(handled.action, "forward");
      await listener.forward(handled.accepted);
    },
    last: () => (sent.at(-1)),
  };
}

/** @param body @returns {any} a row as `gh issue list` returns it, labelled and holding one org brief */
function row(body: string = BRIEF): any {
  return { number: ROW, title: "worker-6 is off", url: `https://github.com/${REPO}/issues/${ROW}`, comments: [{ body, createdAt: "2026-10-05T08:00:00Z", authorAssociation: "OWNER" }] };
}

/**
 * The writer: records each write and applies it to the one row. `failOnce` names a write that throws on its next call.
 * @param body the brief text the row holds
 */
function fixtureGithub(body: string) {
  const labels = ["ready", NEEDS_CHAIRMAN];
  const writes: string[] = [];
  const failOnce: Set<string> = new Set();
  const attempt = (op: string) => {
    if (failOnce.delete(op)) throw new Error(`${op} failed (503)`);
    writes.push(op);
  };
  return {
    labels, writes, failOnce,
    async readRow() { return { state: "OPEN", labels: [...labels], comments: row(body).comments }; },
    async comment() { attempt("comment"); },
    async removeLabel(_row: any, label: string) { attempt("remove-label"); labels.splice(0, labels.length, ...labels.filter((name) => name !== label)); },
    async addLabel(_row: any, label: string) { attempt("set-answer"); labels.push(label); },
  };
}

const refuse = (kind: string) => async () => { throw new Error(`the fixture has no reader for ${kind}`); };

/** The readers: each fact is what the test says it is NOW, and every other kind of read throws, so a verify that read something it did not name fails loudly. */
function fixtureReaders() {
  const facts = { unit: ("active"), up: ["worker-6", "worker-2"] };
  return {
    facts,
    readers: ({
      issue: refuse("issue"), pr: refuse("pr"), run: refuse("run"), ready: refuse("ready"), lastMerge: refuse("last-merge"), comment: refuse("comment"), gate: refuse("gate"), release: refuse("release"),
      async unit() { if (Error.isError(facts.unit)) throw facts.unit; return { state: facts.unit }; },
      async fleet() { return { up: facts.up, down: [], polledAt: Date.parse("2026-10-05T09:55:00Z") }; },
    }),
  };
}

/**
 * A button press under bot message `messageId`.
 * @param id the update id
 * @param data the button's data, as the press carries it
 * @param messageId the bot message the button was under
 */
function press(id: number, data: string, messageId: number) {
  return { update_id: id, callback_query: { id: `cbq-${id}`, from: { id: CHAIRMAN.userId }, data, message: { message_id: messageId, chat: { id: CHAIRMAN.chatId, type: "private" } } } };
}

/** @param actions @returns {string[]} the words of a keyboard, in order */
const wordsOf = (actions: any[] = []): string[] => actions.map((action) => action.data.replace(/^act:/, ""));

describe("the brief's steps are read (the walk's input)", () => {
  test("a Steps: list yields its steps, each with the Verify that follows it, and the Unblocks line", () => {
    const { walk, problem } = readWalk(BRIEF);
    assert.equal(problem, null);
    assert.deepEqual(walk?.steps.map((step) => step.text), ["Press the power button on worker-6.", "Plug the cable into the blue port.", "Wait for the light to go green."]);
    assert.deepEqual(walk?.steps.map((step) => step.verify), [
      { read: "{{unit:worker-6.state}}", compare: "is", expected: "active" }, null, { read: "{{fleet.workers-up}}", compare: "contains", expected: "worker-6" },
    ]);
    assert.equal(walk?.unblocks, "worker-6 is serving on its address again");
  });

  test("the positive control: a brief with no Steps is not a procedure, and the same brief with one is", () => {
    assert.deepEqual(readWalk(BRIEF_HEAD.join("\n")), { walk: null, problem: null });
    assert.notEqual(readWalk(BRIEF).walk, null);
  });

  test("the list ends at the first line that is not part of it, so Unblocks may follow the steps", () => {
    const { steps } = parseSteps(["Steps:", "1. First.", "2. Second,", "   continued here.", "Unblocks: the thing"].join("\n"));
    assert.deepEqual(steps.map((step) => step.text), ["First.", "Second, continued here."]);
  });

  test("one step that cannot be read yields NO steps and a reason, never the steps around it", () => {
    for (const [why, lines, reason] of ([
      ["a Verify that is not a check", ["Steps:", "1. First.", "   Verify: it is on"], /is not "\{\{placeholder\} ?\} is\|contains/],
      ["a Verify that is not in the vocabulary", ["Steps:", "1. First.", "   Verify: {{nothing.here}} is on"], /not a placeholder of the checked-facts vocabulary/],
      ["two Verify lines", ["Steps:", "1. First.", "   Verify: {{ready.count}} is 1", "   Verify: {{ready.count}} is 2"], /two Verify lines/],
      ["no step under the header", ["Steps:", "Unblocks: x"], /no step under it/],
    ])) assertNoSteps(why, lines, reason);
  });

  test("a procedure and a choice are not both: steps beside an options block, or an unreadable list, send no alert and say why", () => {
    const both = requestEvent({ repo: REPO, row: row(`${BRIEF}\nRecommend: A\nTrade-off: it is slower\n<!-- chairman-options: A=yes; B=no -->`), now: 1 });
    assert.equal(both.event, null);
    assert.match(String(both.problem), /^alert not sent: steps: a brief is a procedure or a choice, not both$/);
    const unreadable = requestEvent({ repo: REPO, row: row([...BRIEF_HEAD, "Steps:", "1. First.", "   Verify: whatever"].join("\n")), now: 1 });
    assert.equal(unreadable.event, null);
    assert.match(String(unreadable.problem), /^alert not sent: steps: /);
  });

  test("the step shown is the ledger's position, and the position is NOT part of the ask's state", () => {
    const first = requestEvent({ repo: REPO, row: row(), now: 1, position: 1 });
    const third = requestEvent({ repo: REPO, row: row(), now: 1, position: 3 });
    assert.match(String(first.event?.text), /\nStep 1 of 3: Press the power button on worker-6\.$/);
    assert.match(String(third.event?.text), /\nStep 3 of 3: Wait for the light to go green\.$/);
    assert.equal(first.event?.state, third.event?.state, "a step advancing is the ask being worked, never an update of it");
    assert.notEqual(first.walk, null, "the brief is read as a procedure");
  });
});

describe("(1) a three-step procedure sends step 1 only; Done sends step 2", () => {
  test("the first message is the brief and step 1, under Done / Stuck / Explain more, and nothing of steps 2 and 3", async () => {
    const rig = await harness();
    assert.equal(rig.sent.length, 1);
    const [first] = rig.sent;
    assert.match(first.text, /^What is happening: worker-6 is off/);
    assert.match(first.text, /Step 1 of 3: Press the power button on worker-6\./);
    assert.doesNotMatch(first.text, /blue port|light to go green|Step 2/, "later steps are not sent until the one before is confirmed");
    assert.deepEqual(wordsOf(first.actions), ["done", "stuck", "explain"]);
    assert.deepEqual(first.actions?.map((action) => action.label), ["Done", "Stuck", "Explain more"]);
    assert.equal(first.messageRef, FIRST_REF);
  });

  test("Done reads the step, says what it read with the time, then sends step 2 under the same three buttons", async () => {
    const rig = await harness();
    await rig.pressButton("done", Number(FIRST_REF), FIRST_UPDATE);
    assert.equal(rig.sent.length, 2);
    assert.match(rig.last().text, /^That shows, thanks\.\nI read: active\n\nas of \d\d:\d\dZ\n\nStep 2 of 3: Plug the cable into the blue port\.$/);
    assert.deepEqual(wordsOf(rig.last().actions), ["done", "stuck", "explain"]);
    assert.deepEqual(rig.cleared, [FIRST_REF], "the old step's keyboard is taken off, so a second press cannot happen");
    assert.deepEqual(rig.confirmed(), [1]);
    assert.equal(walkPosition(rig.lines(), KEY), 2);
    assert.deepEqual(rig.github.writes, [], "a step is not the answer: nothing is written to the row until the last one");
    assert.ok(rig.walkLines().every((line) => line.walk === `walk:${KEY}` && line.key === undefined), "a walk line is keyed `walk:<request key>` and carries no `key` the core's fold could read");
    assert.deepEqual(rig.walkLines().map((line) => [line.event, line.step]), [["confirmed", 1], ["shown", 2]]);
  });
});

describe("(2) verification is a read, and not an echo of Done", () => {
  test("a Done whose read shows something else says it cannot see it and does NOT advance; Done, Stuck and Later are offered", async () => {
    const rig = await harness();
    rig.facts.unit = "inactive";
    await rig.pressButton("done", Number(FIRST_REF), FIRST_UPDATE);
    assert.match(rig.last().text, /^I can't see it yet\.\nI read: inactive\n\nas of \d\d:\d\dZ$/);
    assert.deepEqual(wordsOf(rig.last().actions), ["done", "stuck", "later"]);
    assert.deepEqual(rig.confirmed(), [], "the walk did not move");
    assert.equal(walkPosition(rig.lines(), KEY), 1);
    assert.deepEqual(rig.walkLines().map((line) => [line.event, line.step]), [["unseen", 1], ["shown", 1]]);
    rig.facts.unit = "active";
    await rig.pressButton("done", Number(rig.last().messageRef), FIRST_UPDATE + 1);
    assert.match(rig.last().text, /^That shows, thanks\.\nI read: active\n\nas of \d\d:\d\dZ\n\nStep 2 of 3:/);
    assert.deepEqual(rig.confirmed(), [1]);
  });

  test("a read that cannot be made does not advance either, and states nothing about it", async () => {
    const rig = await harness();
    rig.facts.unit = new Error("systemd did not answer");
    await rig.pressButton("done", Number(FIRST_REF), FIRST_UPDATE);
    assert.match(rig.last().text, /^I can't see it: I couldn't read it just now\.\nCould not check, so not stated: \[unit:worker-6\.state\]\.\n\nas of \d\d:\d\dZ$/);
    assert.deepEqual(rig.confirmed(), []);
    assert.deepEqual(wordsOf(rig.last().actions), ["done", "stuck", "later"]);
  });

  test("a read that shows it advances and states the checked fact with its `as of`; `contains` reads a list", async () => {
    const rig = await harness();
    await rig.pressButton("done", Number(FIRST_REF), FIRST_UPDATE);
    await rig.pressButton("done", Number(rig.last().messageRef), FIRST_UPDATE + 1);
    rig.facts.up = ["worker-2"];
    await rig.pressButton("done", Number(rig.last().messageRef), FIRST_UPDATE + 2);
    assert.match(rig.last().text, /^I can't see it yet\.\nI read: worker-2 \(fleet-watch poll \d+m ago\)\n\nas of /, "worker-6 is not in the list, so the step 3 read does not show it");
    rig.facts.up = ["worker-6", "worker-2"];
    await rig.pressButton("done", Number(rig.last().messageRef), FIRST_UPDATE + 3);
    assert.match(rig.last().text, /^That shows, thanks\.\nI read: worker-6, worker-2 \(fleet-watch poll \d+m ago\)\n\nas of /);
  });
});

describe("(3) Stuck orders the liaison once and holds the step", () => {
  test("one order naming the step, a second press is told it already has it, and the walk has not moved", async () => {
    const rig = await harness();
    await rig.pressButton("stuck", Number(FIRST_REF), FIRST_UPDATE);
    assert.equal(rig.orders.length, 1);
    assert.match(rig.orders[0], /^the chairman is stuck at step 1 of 3 of a11ign\/a11ign#3601:\n\n> /);
    assert.match(rig.orders[0], /Step 1 of 3: Press the power button on worker-6\./);
    assert.match(rig.last().text, /^Told the liaison you are stuck at a11ign\/a11ign#3601\.$/);
    await rig.pressButton("stuck", Number(FIRST_REF), FIRST_UPDATE + 1);
    assert.equal(rig.orders.length, 1, "the second press ordered nothing");
    assert.match(rig.last().text, /^The liaison already has that/);
    assert.deepEqual(rig.confirmed(), [], "stuck holds the step");
    assert.equal(rig.github.writes.length, 0);
  });

  test("once per STEP, not per message: a step re-sent after a read that did not show it is not ordered a second time", async () => {
    const rig = await harness();
    rig.facts.unit = "inactive";
    await rig.pressButton("done", Number(FIRST_REF), FIRST_UPDATE);
    const resent = Number(rig.last().messageRef);
    await rig.pressButton("stuck", Number(FIRST_REF), FIRST_UPDATE + 1);
    await rig.pressButton("stuck", resent, FIRST_UPDATE + 2);
    assert.equal(rig.orders.length, 1);
  });

  test("the positive control: Stuck on the NEXT step is a new order, and it names that step", async () => {
    const rig = await harness();
    await rig.pressButton("stuck", Number(FIRST_REF), FIRST_UPDATE);
    await rig.pressButton("done", Number(FIRST_REF), FIRST_UPDATE + 1);
    await rig.pressButton("stuck", Number(rig.last().messageRef), FIRST_UPDATE + 2);
    assert.equal(rig.orders.length, 2);
    assert.match(rig.orders[1], /stuck at step 2 of 3 /);
    assert.match(rig.orders[1], /Plug the cable into the blue port\./);
  });
});

describe("(4) the last verified step answers the row and sends the Unblocks line", () => {
  test("the three writes in the answers path's order, then the closing message; the label is NOT removed before", async () => {
    const rig = await harness();
    await rig.pressButton("done", Number(FIRST_REF), FIRST_UPDATE);
    await rig.pressButton("done", Number(rig.last().messageRef), FIRST_UPDATE + 1);
    assert.ok(rig.github.labels.includes(NEEDS_CHAIRMAN), "two steps confirmed and the row is still asking");
    await rig.pressButton("done", Number(rig.last().messageRef), FIRST_UPDATE + 2);
    assert.deepEqual(rig.github.writes, ["comment", "remove-label", "set-answer"]);
    assert.ok(!rig.github.labels.includes(NEEDS_CHAIRMAN));
    assert.ok(rig.github.labels.includes("answer:ceo"));
    assert.match(rig.last().text, /^That shows, thanks\.\nI read: worker-6, worker-2 .*\n\nThat was the last step\. This unblocks: worker-6 is serving on its address again\nRecorded on the row: ceo has it\.$/s);
    assert.equal(rig.last().actions, undefined, "the closing message asks nothing");
    assert.deepEqual(rig.confirmed(), [1, 2, 3]);
  });

  test("a failed label write leaves the walk on its last step, and the next Done finishes it without writing twice", async () => {
    const rig = await harness();
    await rig.pressButton("done", Number(FIRST_REF), FIRST_UPDATE);
    await rig.pressButton("done", Number(rig.last().messageRef), FIRST_UPDATE + 1);
    const lastStep = Number(rig.last().messageRef);
    rig.github.failOnce.add("remove-label");
    await rig.pressButton("done", lastStep, FIRST_UPDATE + 2);
    assert.match(rig.last().text, /Could not finish writing to a11ign\/a11ign#3601 \(at remove-label\)\. Press Done again to retry/);
    assert.deepEqual(rig.confirmed(), [1, 2], "the last step is confirmed only once the row is answered");
    await rig.pressButton("done", lastStep, FIRST_UPDATE + 3);
    assert.deepEqual(rig.github.writes, ["comment", "remove-label", "set-answer"], "the comment was not written a second time");
    assert.deepEqual(rig.confirmed(), [1, 2, 3]);
  });
});

describe("(5) the ledger is the state: a restart resumes, and a double Done writes once", () => {
  test("a new process over the same ledger carries on from the step the ledger holds", async () => {
    const rig = await harness();
    await rig.pressButton("done", Number(FIRST_REF), FIRST_UPDATE);
    const step2 = Number(rig.last().messageRef);
    rig.restart();
    await rig.pressButton("done", step2, FIRST_UPDATE + 1);
    assert.match(rig.last().text, /^Thanks\. I can't check that one from here, so I'm taking your word for it\.\n\nStep 3 of 3:/);
    assert.deepEqual(rig.confirmed(), [1, 2]);
    assert.equal(walkPosition(rig.lines(), KEY), 3);
  });

  test("a double Done, in sequence, at once, and across a restart, writes ONE confirmed line", async () => {
    const rig = await harness();
    await rig.pressButton("done", Number(FIRST_REF), FIRST_UPDATE);
    await rig.pressButton("done", Number(FIRST_REF), FIRST_UPDATE + 1);
    assert.match(rig.last().text, /^That step was already confirmed\. Nothing was written again\.$/);
    rig.restart();
    await rig.pressButton("done", Number(FIRST_REF), FIRST_UPDATE + 2);
    await Promise.all([rig.pressButton("done", Number(FIRST_REF), FIRST_UPDATE + 3), rig.pressButton("done", Number(FIRST_REF), FIRST_UPDATE + 4)]);
    assert.deepEqual(rig.confirmed(), [1], "one line however many presses");
    assert.equal(rig.sent.filter((message) => message.text.includes("Step 2 of 3")).length, 1, "step 2 was sent once; every other press was told it was already confirmed");
    assert.equal(rig.sent.filter((message) => message.text.startsWith("That step was already confirmed")).length, 4);
  });

  test("a send that failed after the step was confirmed is made again by the next Done on the old message", async () => {
    const rig = await harness();
    rig.failSendOnce();
    await assert.rejects(() => rig.pressButton("done", Number(FIRST_REF), FIRST_UPDATE), /telegram is down/);
    assert.deepEqual(rig.confirmed(), [1]);
    assert.equal(rig.sent.length, 1, "step 2 never reached the chairman");
    await rig.pressButton("done", Number(FIRST_REF), FIRST_UPDATE + 1);
    assert.match(rig.last().text, /^That step was already confirmed\. Nothing was written again\.\n\nStep 2 of 3: Plug the cable into the blue port\.$/);
    assert.deepEqual(wordsOf(rig.last().actions), ["done", "stuck", "explain"]);
    assert.deepEqual(rig.confirmed(), [1], "the walk was not confirmed twice");
    await rig.pressButton("done", Number(rig.last().messageRef), FIRST_UPDATE + 2);
    assert.deepEqual(rig.confirmed(), [1, 2], "the re-sent message is a step message like any other");
  });
});

describe("(6) a step with no Verify says it cannot check", () => {
  test("it is confirmed on Done alone, and says so; the line records that no read decided it", async () => {
    const rig = await harness();
    await rig.pressButton("done", Number(FIRST_REF), FIRST_UPDATE);
    await rig.pressButton("done", Number(rig.last().messageRef), FIRST_UPDATE + 1);
    assert.match(rig.last().text, /I can't check that one from here/);
    assert.doesNotMatch(rig.last().text, /as of|I read:/, "no fact is stated for a step nothing read");
    const confirmedTwo = rig.walkLines().find((line) => line.event === "confirmed" && line.step === 2);
    assert.equal(confirmedTwo.verified, false);
    assert.equal(rig.walkLines().find((line) => line.event === "confirmed" && line.step === 1)?.verified, true);
  });
});

describe("what a walk is not", () => {
  test("a typed reply under a step is conversation for the liaison and never the answer", async () => {
    const rig = await harness();
    await rig.say(10, "it is on now", Number(FIRST_REF));
    assert.deepEqual(rig.conversation, ["it is on now"]);
    assert.deepEqual(rig.github.writes, []);
    assert.ok(rig.github.labels.includes(NEEDS_CHAIRMAN));
    assert.deepEqual(rig.confirmed(), []);
  });

  test("a listener with no readers refuses a procedure, and writes nothing: Done is never taken unread", async () => {
    const rig = await harness({ readers: null });
    await rig.pressButton("done", Number(FIRST_REF), FIRST_UPDATE);
    assert.match(rig.last().text, /^I cannot read a step back from here, so I cannot walk you through this\. Nothing was written\.$/);
    assert.deepEqual(rig.github.writes, []);
    assert.deepEqual(rig.walkLines(), []);
  });

  test("a button that is not part of a walk writes nothing", async () => {
    const rig = await harness();
    await rig.pressButton("approve", Number(FIRST_REF), FIRST_UPDATE);
    assert.match(rig.last().text, /^That is not one of the buttons of this walk-through\. Nothing was written\.$/);
    assert.deepEqual(rig.github.writes, []);
  });

  test("a brief with no Steps is answered as it always was: Done resolves it, and the positive control for every refusal above", async () => {
    const rig = await harness({ body: BRIEF_HEAD.join("\n") });
    await rig.pressButton("done", Number(FIRST_REF), FIRST_UPDATE);
    assert.deepEqual(rig.github.writes, ["comment", "remove-label", "set-answer"]);
    assert.deepEqual(rig.walkLines(), []);
  });
});

function assertNoSteps(why: string, lines: string[], reason: RegExp) {
  const parsed = parseSteps(lines.join("\n"));
  assert.deepEqual(parsed.steps, [], why);
  assert.match(String(parsed.problem), reason, why);
}
