// @ts-check
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";

import { present } from "../lib/present.ts";
import { createAnswers, requestActions } from "./answers.ts";
import { briefSource } from "./brief-source.test.support.ts";
import type { RecordingProvider, RowOptions, SentToChat, WatchedRun } from "./forme-button.types.ts";
import { createInbound } from "./inbound.ts";
import { actionData } from "./inbound/button-data.ts";
import { createLedger, readLedgerLines } from "./ledger/ledger.ts";
import { FORME_STEP } from "./session-queue/approval.ts";
import { NEEDS_CHAIRMAN } from "./sources/requests.ts";
import type { RequestRow } from "./sources/requests.types.ts";
import { parseChairmanAct } from "./sources/requests/chairman-act.ts";
import { runWatch } from "./watch-program.ts";

const REPO = "a11ign/a11ign";
const ROW = 3982;
const KEY = `request:${REPO}#${ROW}`;
const START = Date.parse("2026-10-07T09:00:00Z");
const CHAIRMAN = Object.freeze({ userId: 4242, chatId: 4242 });
const FORME_DATA = actionData("forme");
/** A brief that names no act draws no button, because a press would then OK an unnamed act. */
const ACT = "Do it for me: add the first-publish token to the queue for your own session";

const REQUIRED = [
  "What is happening: the publish token is not set", "Ask: say whether I may set it", "Only you because: the token is his to authorise", "Checked: 09:00Z, gh api printed false",
  "How long: two minutes", "Unblocks: the first publish",
];
const NOT_HIS_CLAUDE = "Not the chairman's Claude session because: it is a decision only he can make";

/**
 * @param shape the row's options
 * @param shape.act whether the brief names an act
 * @param shape.options how many options the brief offers
 * @returns a labelled row whose newest brief is complete
 */
function row({ act = false, options = 0 }: RowOptions = {}): Record<string, unknown> {
  const ids = Array.from({ length: options }, (_, at) => String.fromCodePoint(65 + at));
  const block = options > 0 ? `\n<!-- chairman-options: ${ids.map((id) => `${id}=choice ${id}`).join("; ")} -->` : "";
  const tail = options > 0 ? ["Recommend: A", "Trade-off: A costs a day"] : [NOT_HIS_CLAUDE];
  const body = `**ceo — BRIEF for the chairman: decide.**${block}\n${[...REQUIRED, ...tail, ...(act ? [ACT] : [])].join("\n")}`;
  return { number: ROW, title: "Set the token", url: `https://github.com/${REPO}/issues/${ROW}`, comments: [{ body, createdAt: "2026-10-07T08:00:00Z", authorAssociation: "MEMBER" }] };
}

const scratch = mkdtempSync(join(tmpdir(), "messaging-forme-button-"));
after(() => rmSync(scratch, { recursive: true, force: true }));
const ledgerCounter = { next: 0 };

/**
 * One watcher pass over one ledger file.
 * @param asking the labelled row the source gives the watcher, with its brief
 * @returns the message the provider was handed, the ledger's path and a reader of the ledger
 */
async function watched(asking: Record<string, unknown>): Promise<WatchedRun> {
  ledgerCounter.next += 1;
  const path = join(scratch, `ledger-${ledgerCounter.next}.jsonl`);
  const ledger = () => createLedger({ path, now: () => START });
  const provider = numericProvider();
  await runWatch({ github: {}, provider, ledger: ledger(), now: () => START, repo: REPO, summary: null, milestonesPath: null, failureLogPath: null, sources: [briefSource(REPO, () => [asking as RequestRow])] });
  return { sent: provider.sent[0], path, ledger };
}

/**
 * @returns a recording provider with the message ids a Telegram chat would give (a press names its message by an integer). It is inline, because the acceptance command is a bare `node --test` and cannot load `fake-provider.ts`.
 */
function numericProvider(): RecordingProvider {
  const sent: SentToChat[] = [];
  return {
    id: "recording", sent,
    capabilities: { silent: true, buttons: true, replies: true, conversation: true, maxText: 4096 },
    async send(message: SentToChat) { sent.push({ text: message.text, actions: message.actions }); return { messageRef: String(500 + sent.length), silent: false }; },
    async poll() { return { updates: [], cursor: 0 }; },
  };
}

/**
 * @param sent the message the provider was handed, with its actions
 * @returns the callback data of the keyboard the provider was handed
 */
const dataOf = (sent: SentToChat): string[] => (sent.actions ?? []).map((action) => action.data);

describe("the brief names the act in one line", () => {
  test("parseChairmanAct reads the line, in any markup the other lines allow, and says nothing for a brief without one", () => {
    assert.equal(parseChairmanAct("Ask: x\nDo it for me: add the token"), "add the token");
    assert.equal(parseChairmanAct("**Do it for me:** add `the` token"), "add the token", "markup is not part of the act");
    assert.equal(parseChairmanAct("- Do it for me: add the token\nUnblocks: y"), "add the token", "the next line is not the act");
    assert.equal(parseChairmanAct("Ask: x\nUnblocks: y"), null, "a brief that names no act");
    assert.equal(parseChairmanAct("Do it for me:   \nUnblocks: y"), null, "a label with no act after it names none");
    assert.equal(parseChairmanAct("Ask: please do it for me: whatever"), null, "the label is a line's start and not a phrase inside one");
  });
});

describe("a keyboard carries the button only when the brief names the act", () => {
  test("requestActions: Approve, Explain more, Later, then Do it for me, whose data is actionData(forme)", () => {
    const withAct = requestActions([], "add the token");
    assert.deepEqual(withAct.map((action) => action.data), ["act:approve", "act:explain", "act:later", FORME_DATA]);
    assert.equal(withAct.at(-1)?.label, "Do it for me");
    assert.deepEqual(requestActions([]).map((action) => action.data), ["act:approve", "act:explain", "act:later"], "control: no act, no button");
    assert.deepEqual(requestActions([{ id: "A", label: "x" }], null).map((action) => action.data), ["ans:A", "act:explain", "act:later"]);
  });

  test("POSITIVE CONTROL: an act and too many options for the button carries NO keyboard, and the same options without the act still do", () => {
    const options = ["A", "B", "C", "D", "E", "F"].map((id) => ({ id, label: id }));
    assert.deepEqual(requestActions(options, "add the token"), [], "six options leave no room for a third fixed button: all or nothing");
    assert.equal(requestActions(options).length, 8, "control: six options with no act fill the keyboard, so the refusal above is the button's doing");
    assert.equal(requestActions(options.slice(0, 5), "add the token").length, 8, "five options and the button fit");
  });

  test("the watcher draws it from the brief, and the brief without the line draws the keyboard it always drew", async () => {
    const named = await watched(row({ act: true }));
    assert.deepEqual(dataOf(named.sent), ["act:approve", "act:explain", "act:later", FORME_DATA]);
    const unnamed = await watched(row());
    assert.deepEqual(dataOf(unnamed.sent), ["act:approve", "act:explain", "act:later"]);
  });

  test("the act is in the message he reads, so the OK a press gives is for a stated act", async () => {
    const named = await watched(row({ act: true }));
    assert.match(named.sent.text, /^Do it for me: add the first-publish token to the queue for your own session$/m);
    const unnamedRun = await watched(row());
    assert.doesNotMatch(unnamedRun.sent.text, /Do it for me/);
  });

  test("a brief with options carries the button after Later, and one with too many carries no keyboard", async () => {
    const twoOptions = await watched(row({ act: true, options: 2 }));
    assert.deepEqual(dataOf(twoOptions.sent), ["ans:A", "ans:B", "act:explain", "act:later", FORME_DATA]);
    const sixOptions = await watched(row({ act: true, options: 6 }));
    assert.equal(sixOptions.sent.actions, undefined, "no keyboard, not one missing the button");
    const plainSix = await watched(row({ options: 6 }));
    assert.equal(plainSix.sent.actions?.length, 8, "control: six options with no act are drawn");
  });
});

describe("the button that is drawn is the button that works", () => {
  test("the press its data carries reaches doItForMe and writes the one ledger line, once", async () => {
    const { sent, path, ledger } = await watched(row({ act: true }));
    const drawn = present(sent.actions, "the keyboard").find((action) => action.label === "Do it for me");
    const inbound = createInbound({ ledger: ledger(), chairman: CHAIRMAN });
    const labels = new Set(["ready", NEEDS_CHAIRMAN]);
    const github = (({
      readRow: async () => ({ state: "OPEN", labels: [...labels], comments: (row({ act: true }).comments) }),
      comment: async () => {}, removeLabel: async () => {}, addLabel: async () => {},
    }));
    const answers = createAnswers({ ledger: ledger(), github, chairman: CHAIRMAN, answerLabel: "answer:ceo", now: () => START });
    const messageId = readLedgerLines(path).find((line) => line.key === KEY && line.status === "sent")?.providerMessageId;
    const update = (id: number) => ({
      update_id: id, callback_query: { id: `cbq-${id}`, from: { id: CHAIRMAN.userId }, data: drawn.data, message: { message_id: Number(messageId), chat: { id: CHAIRMAN.chatId, type: "private" } } },
    });
    const handled = (inbound.handle(update(1)));
    assert.equal(handled.action, "forward", JSON.stringify(handled));
    const answered = await answers.answer(handled.accepted);
    assert.equal(answered.reason, "queued-for-session");
    const written = readLedgerLines(path).filter((line) => line.direction === "answer" && line.step === FORME_STEP);
    assert.deepEqual(written.map(({ via, messageRef }) => ({ via, messageRef })), [{ via: "button", messageRef: messageId }]);
    assert.equal(labels.has(NEEDS_CHAIRMAN), true, "a press is a request and not an answer: the row is still asking");
  });
});
