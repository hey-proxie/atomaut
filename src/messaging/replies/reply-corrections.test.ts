// @ts-check
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";

import { correctedOf, harness, refusalOf, replyOver, STAMP } from "./reply-fixture.ts";
import { forgetActivation } from "../../plugins/active.ts";

afterEach(() => forgetActivation());

/** The row #3542 as GitHub has it: closed, and not a pull request (the pull request read throws, as the real one does for an issue). */
const closedRow = {
  issue: async (number: number) => ({ number, state: "closed", labels: [] }),
  pr: async (number: number) => { throw new Error(`no pull request ${number}`); },
};

const nothingReads = async () => { throw new Error("HTTP 404"); };

describe("#3565: a refusal reads the row itself and names the fix with its values in, and the corrected text then sends", () => {
  test("(a) '#3542 is closed' is refused with the corrected text, and that text SENDS and says '#3542 is closed'", async () => {
    const { reply, provider } = harness({ overrides: closedRow });
    const refused = (await reply.send("#3542 is closed"));
    assert.equal(refused.outcome, "refused");
    assert.equal(refused.corrected, "#{{issue:3542.number}} is {{issue:3542.state}}");
    assert.equal(provider.sent.length, 0);
    const sent = await reply.send(refused.corrected);
    assert.equal(sent.outcome, "sent");
    assert.deepEqual(provider.sent.map((message) => message.text), [`#3542 is closed\n\n${STAMP}`]);
  });

  test("(d) the refusal for a bare '#3542' names '#{{issue:3542.number}}' and what the row reads, and not a template with N", async () => {
    const { reply } = harness({ overrides: closedRow });
    const refused = refusalOf(await reply.send("Looking at #3542."));
    assert.equal(refused.problems.length, 1);
    assert.match(refused.problems[0].reason, /write #\{\{issue:3542\.number\}\}; it is a row and reads "closed" now/);
    assert.doesNotMatch(refused.problems[0].reason, /:N\./);
    assert.equal(refused.corrected, "Looking at #{{issue:3542.number}}.");
  });

  test("(b) a state the reader did NOT return is still refused: '#3542 is merged' over a row that reads closed (positive control for the filter)", async () => {
    const { provider, result: refused } = await replyOver(closedRow, "#3542 is merged");
    assert.equal(refused.outcome, "refused");
    assert.equal(refused.corrected, undefined);
    assert.match(refused.problems[1].reason, /"merged" is a state word.*the reader returned "closed" for #3542, not "merged"/);
    assert.deepEqual(provider.sent, []);
  });

  test("a pull request is found by the second read: '#2881 is merged' becomes the pr placeholders, because the issue read refuses a pull request", async () => {
    const { reply, provider } = harness({ overrides: { issue: async (number: number) => { throw new TypeError(`${number} is a pull request`); } } });
    const refused = refusalOf(await reply.send("#2881 is merged"));
    assert.equal(refused.corrected, "#{{pr:2881.number}} is {{pr:2881.state}}");
    assert.match(refused.problems[0].reason, /it is a pull request and reads "merged" now/);
    const sentCorrection = await reply.send(correctedOf(refused));
    assert.equal(sentCorrection.outcome, "sent");
    assert.equal(provider.sent[0].text, `#2881 is merged\n\n${STAMP}`);
  });

});

describe("#3565: a refusal reads the row itself and names the fix with its values in, and the corrected text then sends", () => {
  test("a number neither reader can return is refused with why, and offers nothing to send", async () => {
    const { provider, result: refused } = await replyOver({ issue: nothingReads, pr: nothingReads }, "#9999 is closed");
    assert.equal(refused.outcome, "refused");
    assert.equal(refused.corrected, undefined);
    const [problem] = refused.problems;
    assert.match(problem.reason, /neither a row nor a pull request #9999 could be read \(.*HTTP 404/);
    assert.deepEqual(provider.sent, []);
  });

  test("(c) a secret-shaped string is still refused, and the row's fix does not carry it into a corrected text", async () => {
    const { provider, result: refused } = await replyOver(closedRow, "#3542 token 123456:fixture-token");
    assert.equal(refused.outcome, "refused");
    assert.equal(refused.corrected, undefined);
    assert.ok(refused.problems.some((problem: any) => /"123456" is a number outside a placeholder/.test(problem.reason)));
    assert.deepEqual(provider.sent, []);
  });

  test("two rows in one text: each '#N' is named with its value, no state is guessed for either, and no corrected text is offered while a state word stands", async () => {
    const { reply } = harness({ overrides: closedRow });
    const refused = refusalOf(await reply.send("#3542 and #2881 are closed"));
    assert.equal(refused.corrected, undefined);
    assert.match(refused.problems[0].reason, /#\{\{issue:3542\.number\}\}/);
    assert.match(refused.problems[1].reason, /#\{\{issue:2881\.number\}\}/);
    assert.doesNotMatch(refused.problems[2].reason, /issue:\d+\.state/);
  });

  test("an opinion under 'My read:' is carried into the corrected text as written", async () => {
    const { reply } = harness({ overrides: closedRow });
    const refused = refusalOf(await reply.send("#3542 is closed.\nMy read: that is fine, and 7 is plenty."));
    assert.equal(refused.corrected, "#{{issue:3542.number}} is {{issue:3542.state}}.\nMy read: that is fine, and 7 is plenty.");
  });

  test("(e) text the filter accepted before is accepted now, and a text with no '#N' in it causes no extra read", async () => {
    const { reply, provider, calls } = harness({ overrides: closedRow });
    const sent = await reply.send("Row #{{issue:3542.number}} is {{issue:3542.state}}; {{ready.count}} ready.");
    assert.equal(sent.outcome, "sent");
    assert.equal(provider.sent[0].text, `Row #3542 is closed; 7 ready.\n\n${STAMP}`);
    assert.deepEqual([calls.issue, calls.pr], [1, undefined]);
  });

  test("a reply naming more rows than the bound reads only that many", async () => {
    const { reply, calls } = harness({ overrides: closedRow });
    await reply.send("#1 #2 #3 #4 #5 #6 #7 #8");
    assert.equal(calls.issue, 5);
  });
});
