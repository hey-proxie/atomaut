// @ts-check

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";

import { PROVENANCE } from "../answers.ts";
import type { RowRef } from "../answers.types.ts";
import { createLedger } from "../ledger/ledger.ts";
import type { Ledger } from "../ledger/record.types.ts";
import { requestEvent } from "../sources/requests.ts";
import { latestBrief } from "../sources/requests/latest-brief.ts";
import type { CorrectorOptions, FakeGithubOptions } from "./correct.types.ts";
import { createCorrector, REROUTE_TO, VERBS, WITHDRAW_REASONS } from "./correct-program.ts";

const NOW = Date.parse("2026-10-04T15:00:00Z");
const REPO = "a11ign/a11ign";
const ROW = { repo: REPO, number: 3333 };
const REF = "45";
const WORDS = "That label is wrong, it is done already. <!-- hidden -->";
const REROUTE_LABEL = `answer:${REROUTE_TO}`;
const NEEDS = "needs:chairman";
const OLD_BRIEF = "BRIEF for the chairman\nWhat is happening: the first publish is ready.\nAsk: pick one.\nOnly you because: the token is yours.\nChecked: the registry.\nHow long: ten minutes.\nUnblocks: the release.\nNot the chairman's Claude session because: it holds no npm login.";
const NEW_BRIEF = OLD_BRIEF.replace("the first publish is ready", "the publish is already done, so only the tag is left").replace("Ask: pick one.", "Ask: push the tag.");

const scratch = mkdtempSync(join(tmpdir(), "messaging-correct-"));
after(() => rmSync(scratch, { recursive: true, force: true }));
const ledgerCounter = { count: 0 };

/**
 * @param text the text to hash
 */
const sha256Of = (text: string): string => createHash("sha256").update(text, "utf8").digest("hex");

async function assertRefusedUnwritten(order: Parameters<ReturnType<typeof corrector>["correct"]>[0], why: string) {
  const { github, correct } = corrector();
  const result = await correct(order);
  assert.equal(result.outcome, "refused", why);
  assert.deepEqual(github.calls, []);
}

async function assertVerbRefused(as: string) {
  const { ledger, github, correct } = corrector();
  const before = ledger.read().length;
  const result = await correct({ row: ROW, ref: REF, as, reason: "stale", text: WORDS });
  assert.equal(result.outcome, "refused", as);
  assert.match(result.say, /is not one of withdraw, reroute, re-ask/);
  assert.deepEqual([github.calls, ledger.read().length], [[], before]);
}

async function assertRefusedByRefAndWords(as: string, reason: string | undefined) {
  const { github, correct } = corrector();
  const unknownRef = await correct({ row: ROW, ref: "99", as, reason, text: as === "re-ask" ? NEW_BRIEF : WORDS });
  assert.equal(unknownRef.outcome, "refused", `${as}: unknown ref`);
  if (as !== "re-ask") {
    const otherWords = await correct({ row: ROW, ref: REF, as, reason, text: "something else" });
    assert.equal(otherWords.outcome, "refused", `${as}: other words`);
  }
  assert.deepEqual(github.calls, [], as);
}

async function assertResumedAtSecondStep(as: string, second: string) {
  const { ledger, github, correct } = corrector({ github: fakeGithub({ failOnce: [second] }) });
  const ask = () => correct({ row: ROW, ref: REF, as, reason: "stale", text: WORDS });
  const firstTry = await ask();
  assert.equal(firstTry.outcome, "failed", `${as}: first`);
  assert.deepEqual(linesOf(ledger, as).map((line) => line.step), ["comment", "failed"]);
  const secondTry = await ask();
  assert.equal(secondTry.outcome, "done", `${as}: second`);
  const thirdTry = await ask();
  assert.equal(thirdTry.outcome, "already", `${as}: third`);
  assert.equal(github.row.comments.length, 2, `${as}: the old brief and ONE comment of ours`);
  assert.deepEqual(github.calls, ["comment", second, second], `${as}: the comment was not repeated`);
}

/**
 * The corrector over a GitHub fake, with the clock at NOW.
 * @param ports the GitHub fake the corrector runs over
 * @param ports.github the GitHub fake
 */
function corrector({ github = fakeGithub() }: CorrectorOptions = {}) {
  const ledger = ledgerWithMessage();
  return { ledger, github, correct: createCorrector({ ledger, github, now: () => NOW, rerouteLabel: REROUTE_LABEL }).correct };
}

/**
 * A GitHub that is an object: the labels and comments a row holds (an old brief to begin with), every call made, and a step that fails once when named.
 * @param options the row's starting labels and the steps that fail once
 * @param options.labels the labels the row starts with
 * @param options.failOnce the steps that fail once, by name
 */
export function fakeGithub({ labels = [NEEDS, "backlog"], failOnce = [] }: FakeGithubOptions = {}) {
  const row = { labels: [...labels], comments: [{ body: OLD_BRIEF, createdAt: new Date(NOW - 1000).toISOString(), authorAssociation: "MEMBER" }] };
  const calls: string[] = [];
  const failing = new Set(failOnce);
  const attempt = (step: string) => {
    calls.push(step);
    if (failing.delete(step)) throw new Error(`${step} failed`);
  };
  return {
    row, calls,
    async readRow() { return { state: "OPEN", labels: [...row.labels], comments: row.comments }; },
    async comment(_row: RowRef, body: string) {
      attempt("comment");
      row.comments.push({ body, createdAt: new Date(NOW + row.comments.length).toISOString(), authorAssociation: "MEMBER" });
    },
    async removeLabel(_row: RowRef, label: string) {
      attempt("remove-label");
      row.labels = row.labels.filter((name) => name !== label);
    },
    async addLabel(_row: RowRef, label: string) {
      attempt("set-answer");
      row.labels.push(label);
    },
  };
}

/** @returns a ledger holding message 45 and its receipt, in its own file, with the clock at NOW */
function ledgerWithMessage(): Ledger {
  const ledger = createLedger({ path: join(scratch, `ledger-${ledgerCounter.count += 1}.jsonl`), now: () => NOW });
  ledger.append({ direction: "in", updateId: 11, verdict: "forward", reason: null, kind: "message", userId: 7, chatId: 7, chatType: "private", length: WORDS.length, sha256: sha256Of(WORDS) });
  ledger.append({ direction: "in", origin: "converse", updateId: 11, messageRef: REF, verdict: "queued", handoff: "handoff/liaison/x", ackRef: "46", error: null });
  return ledger;
}

/**
 * The ledger's lines of one direction.
 * @param ledger the ledger the lines are read from
 * @param verb the direction to keep
 */
const linesOf = (ledger: Ledger, verb: string) => ledger.read().filter((line) => line.direction === verb);

describe("chairman:correct", () => {
  test("withdraw removes the label, comments with the reason and his words, and writes a `withdraw` ledger line with the reason", async () => {
    const { ledger, github, correct } = corrector();
    const result = await correct({ row: ROW, ref: REF, as: "withdraw", reason: "already-done", text: WORDS });
    assert.equal(result.outcome, "done");
    assert.deepEqual(github.row.labels, ["backlog"], "needs:chairman is gone and nothing else is");
    const [{ body }] = github.row.comments.slice(1);
    assert.ok(body.startsWith(`Withdrawn by liaison from the chairman's message ${REF}; not written by the chairman`), body);
    assert.match(body, /because it is already done/);
    assert.ok(body.includes("> That label is wrong, it is done already. &lt;!-- hidden --&gt;"), "his words, quoted, with the comment marker escaped");
    assert.equal(body.includes(PROVENANCE), false);
    assert.deepEqual(linesOf(ledger, "withdraw").map(({ step, reason, messageRef, request }) => ({ step, reason, messageRef, request })), [
      { step: "comment", reason: "already-done", messageRef: REF, request: `request:${REPO}#3333` },
      { step: "remove-label", reason: "already-done", messageRef: REF, request: `request:${REPO}#3333` },
    ]);
    assert.deepEqual(github.calls, ["comment", "remove-label"], "the comment is first: a failed comment leaves the row still asking");
  });

  test("withdraw takes only a reason from the closed three", async () => {
    for (const reason of [undefined, "", "because", "constructor"]) await assertRefusedUnwritten({ row: ROW, ref: REF, as: "withdraw", reason, text: WORDS }, String(reason));
    assert.deepEqual(Object.keys(WITHDRAW_REASONS), ["stale", "wrongly-labelled", "already-done"]);
    for (const reason of Object.keys(WITHDRAW_REASONS)) {
      const result = await corrector().correct({ row: ROW, ref: REF, as: "withdraw", reason, text: WORDS });
      assert.equal(result.outcome, "done", reason);
    }
  });

  test("reroute sets answer:product-manager and NO other label, and says what the chairman said; the control is withdraw, which does remove one", async () => {
    const { ledger, github, correct } = corrector();
    const result = await correct({ row: ROW, ref: REF, as: "reroute", text: WORDS });
    assert.equal(result.outcome, "done");
    assert.deepEqual(github.row.labels, [NEEDS, "backlog", REROUTE_LABEL], "one label added, none removed");
    assert.deepEqual(github.calls, ["comment", "set-answer"]);
    assert.ok(github.row.comments[1].body.startsWith(`Rerouted by liaison from the chairman's message ${REF}; not written by the chairman`));
    assert.deepEqual(linesOf(ledger, "reroute").map(({ step, to }) => ({ step, to })), [{ step: "comment", to: REROUTE_TO }, { step: "set-answer", to: REROUTE_TO }]);
    const control = corrector();
    await control.correct({ row: ROW, ref: REF, as: "withdraw", reason: "stale", text: WORDS });
    assert.notDeepEqual(control.github.row.labels, [NEEDS, "backlog"], "the same fake shows a label leaving when one does");
  });

  test("re-ask writes a brief that latestBrief reads as the newest and the watcher's reader accepts", async () => {
    const { github, correct } = corrector();
    const result = await correct({ row: ROW, ref: REF, as: "re-ask", text: NEW_BRIEF });
    assert.equal(result.outcome, "done");
    const newest = latestBrief(github.row.comments);
    assert.ok(newest !== null && newest.body.startsWith("BRIEF for the chairman\nWhat is happening: the publish is already done"), "the new brief supersedes the old");
    assert.ok(newest.body.endsWith(`Re-asked by liaison from the chairman's message ${REF}; not written by the chairman`));
    const { event, problem } = requestEvent({ repo: REPO, row: { number: 3333, title: "", url: "u", comments: github.row.comments }, now: NOW });
    assert.equal(problem, null);
    assert.match(String(event?.text), /Ask: push the tag\./);
    assert.deepEqual(github.row.labels, [NEEDS, "backlog"], "re-ask touches no label: the row is still asking");
  });

  test("a brief the watcher would send no alert for is refused before it is written, though latestBrief would take it as the newest", async () => {
    const lacking = NEW_BRIEF.replace(/^Unblocks:.*$/m, "");
    for (const brief of [lacking, "no marker, no lines", "", `${NEW_BRIEF}\n<!-- chairman-options: A=one; A=two -->`]) {
      await assertRefusedUnwritten({ row: ROW, ref: REF, as: "re-ask", text: brief }, brief.slice(0, 30));
    }
    const control = fakeGithub();
    control.row.comments.push({ body: lacking, createdAt: new Date(NOW + 5).toISOString(), authorAssociation: "MEMBER" });
    assert.equal(latestBrief(control.row.comments)?.body, lacking, "it WOULD have been the newest, which is why it is checked first");
  });
});

describe("chairman:correct", () => {
  test("a verb outside the three is refused, and so is no verb; nothing is written for either", async () => {
    assert.deepEqual(VERBS, ["withdraw", "reroute", "re-ask"]);
    for (const as of ["close", "approve", "answer", "relabel", "edit", "", "undefined", "WITHDRAW", "__proto__", "toString"]) await assertVerbRefused(as);
  });

  test("a ref the ledger does not hold, or words it did not hash, are refused by every verb", async () => {
    const verbs: [string, string | undefined][] = [["withdraw", "stale"], ["reroute", undefined], ["re-ask", undefined]];
    for (const [as, reason] of verbs) await assertRefusedByRefAndWords(as, reason);
  });

  test("a failure between the two steps is resumed by the next call, which does the second only; a third does nothing", async () => {
    for (const [as, second] of [["withdraw", "remove-label"], ["reroute", "set-answer"]]) await assertResumedAtSecondStep(String(as), String(second));
  });

  test("a withdraw that failed at the label is finished even when the label is already gone; a fresh one on a row that is not asking is refused", async () => {
    const { github, correct } = corrector({ github: fakeGithub({ labels: ["backlog"] }) });
    const fresh = await correct({ row: ROW, ref: REF, as: "withdraw", reason: "stale", text: WORDS });
    assert.equal(fresh.outcome, "refused");
    assert.match(fresh.say, /is not asking the chairman anything now/);
    assert.deepEqual(github.calls, []);
    const started = corrector({ github: fakeGithub({ failOnce: ["remove-label"] }) });
    const startedResult = await started.correct({ row: ROW, ref: REF, as: "withdraw", reason: "stale", text: WORDS });
    assert.equal(startedResult.outcome, "failed");
    started.github.row.labels = ["backlog"];
    const retried = await started.correct({ row: ROW, ref: REF, as: "withdraw", reason: "stale", text: WORDS });
    assert.equal(retried.outcome, "done");
  });
});
