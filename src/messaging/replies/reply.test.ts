// @ts-check
import assert from "node:assert/strict";
import { join } from "node:path";
import { afterEach, describe, test } from "node:test";

import { createFakeProvider } from "../providers/fake-provider.ts";
import { createLedger, deliveredTimestamps, foldLedger, readLedgerLines } from "../ledger/ledger.ts";
import { MASK, QUOTE_LIMIT, describeAge, parsePlaceholders } from "../placeholders.ts";
import { createReply, prepareReply } from "./reply.ts";
import { HOUR, MINUTE, NOW, PLACEHOLDERS_ONLY, REPO, STAMP, fixtureReaders, harness, replyOver, scratch } from "./reply-fixture.ts";
import { forgetActivation } from "../../plugins/active.ts";

afterEach(() => forgetActivation());

describe("done-when 1: a placeholder renders what its reader returns, and the message ends with the as-of stamp", () => {
  test("{{pr:2881.state}} renders the fixture's state, and the stamp is the last line", async () => {
    const { provider, result } = await replyOver({}, "Status: {{pr:2881.state}}");
    assert.equal(result.outcome, "sent");
    assert.deepEqual(provider.sent.map((message) => message.text), [`Status: merged\n\n${STAMP}`]);
  });

  test("the state is READ, not remembered: a different fixture answer is a different message (the positive control against a hard-coded render)", async () => {
    const { reply, provider } = harness({ overrides: { pr: async (number) => ({ number, state: "open", review: "REVIEW_REQUIRED" }) } });
    await reply.send("Status: {{pr:2881.state}}");
    assert.equal(provider.sent[0].text, `Status: open\n\n${STAMP}`);
  });

  test("every kind in the vocabulary renders its field", async () => {
    const { reply, provider } = harness();
    const text = ["{{issue:2910.labels}}", "{{issue:2910.state}}", "{{issue:2910.number}}", "{{pr:2881.review}}", "{{run:36891064128.conclusion}}",
      "{{ready.count}}", "{{last-merge.age}}", "{{unit:work-tick.state}}"].join("|");
    await reply.send(text);
    assert.equal(provider.sent[0].text, `in-progress, lane:any, ready|open|2910|APPROVED|failure|7|3h 12m|active\n\n${STAMP}`);
  });

  test("a row comment is quoted verbatim, line by line, followed by its link", async () => {
    const { reply, provider } = harness();
    await reply.send("The ruling:\n{{comment:5.quote}}");
    assert.equal(provider.sent[0].text, `The ruling:\n> Ruled: hold.\n> Until Monday.\nhttps://github.com/${REPO}/issues/2910#issuecomment-5\n\n${STAMP}`);
  });

  test("a quote over the limit is refused rather than cut", async () => {
    const { reply, provider } = harness({ overrides: { comment: async () => ({ body: "x".repeat(QUOTE_LIMIT + 1), url: "https://example.test/c" }) } });
    const result = await reply.send("{{comment:5.quote}}");
    assert.equal(result.outcome, "refused");
    assert.match(JSON.stringify(result), /over the 1000/);
    assert.deepEqual(provider.sent, []);
  });

  test("a thing is read ONCE however many of its fields the text uses, and every distinct thing is read", async () => {
    const { reply, calls } = harness();
    await reply.send("{{pr:1.state}} {{pr:1.review}} {{pr:1.number}} {{pr:1.state}} {{pr:2.state}} {{ready.count}}");
    assert.deepEqual(calls, { pr: 2, ready: 1 });
  });

  test("labels read as a sorted list, and none reads as 'no labels' (an empty render would look like nothing to report)", async () => {
    const empty = harness({ overrides: { issue: async (number) => ({ number, state: "open", labels: [] }) } });
    await empty.reply.send("{{issue:1.labels}}");
    assert.equal(empty.provider.sent[0].text, `no labels\n\n${STAMP}`);
  });

  test("an age is the two most significant units", () => {
    assert.equal(describeAge(0), "0m");
    assert.equal(describeAge(59 * MINUTE + 59_000), "59m");
    assert.equal(describeAge(HOUR), "1h 0m");
    assert.equal(describeAge(26 * HOUR + 30 * MINUTE), "1d 2h");
    assert.throws(() => describeAge(-1), /not an age/);
  });
});

describe("done-when 2: a reader that fails REFUSES the send and names the placeholder; the refusal is itself sendable", () => {
  const failing = { pr: async () => { throw new Error("HTTP 502 from the pulls endpoint"); } };

  test("the refusal names the placeholder as written and the reader's reason, and nothing is sent", async () => {
    const { reply, provider } = harness({ overrides: failing });
    const result = await reply.send("Status: {{pr:2881.state}}");
    assert.equal(result.outcome, "refused");
    assert.equal((result).problems.length, 1);
    assert.equal((result).problems[0].placeholder, "{{pr:2881.state}}");
    assert.match((result).problems[0].reason, /502/);
    assert.deepEqual(provider.sent, []);
  });

  test("the refusal's `sendable` text passes the same checker and says it could not check", async () => {
    const { reply, provider } = harness({ overrides: failing });
    const refusal = (await reply.send("Status: {{pr:2881.state}}"));
    const told = await reply.send(refusal.sendable);
    assert.equal(told.outcome, "sent");
    assert.deepEqual(provider.sent.map((message) => message.text), [`Could not check, so not stated: [pr:2881.state].\n\n${STAMP}`]);
  });

  test("EVERY failed placeholder is named, in one refusal, and the ones that read fine are not", async () => {
    const { reply } = harness({ overrides: { pr: async () => { throw new Error("no"); }, ready: async () => { throw new Error("no"); } } });
    const refusal = (await reply.send("{{pr:1.state}} {{issue:2.state}} {{ready.count}}"));
    assert.deepEqual(refusal.problems.map((problem: any) => problem.placeholder), ["{{pr:1.state}}", "{{ready.count}}"]);
    assert.equal(refusal.sendable, "Could not check, so not stated: {{unchecked:pr:1.state}}, {{unchecked:ready.count}}.");
  });

  test("a reader that answers with nothing is a failure too: a blank render would read as 'nothing to report'", async () => {
    for (const empty of ["", " ".repeat(3), null, undefined]) await assertEmptyStateRefused(empty);
  });

  test("a reader's reason is redacted: a token in an error message does not reach the caller's refusal", async () => {
    const token = "ghp_abcdefghijklmnopqrstuvwxyz0123456789";
    const { reply } = harness({ overrides: { pr: async () => { throw new Error(`request failed, token=${token}`); } } });
    const refusal = (await reply.send("{{pr:1.state}}"));
    assert.ok(!JSON.stringify(refusal).includes(token));
    assert.match(refusal.problems[0].reason, /redacted/);
  });

  test("{{unchecked:...}} reads nothing, and it takes a placeholder, not words (it cannot carry a claim)", async () => {
    const { reply, provider, calls } = harness();
    const uncheckedOutcome = await reply.send("{{unchecked:ready.count}}");
    assert.equal(uncheckedOutcome.outcome, "sent");
    assert.deepEqual(calls, {}, "no reader was asked");
    for (const claim of ["{{unchecked:2881 is merged}}", "{{unchecked:pr:2881}}", "{{unchecked:the build is green.state}}"]) {
      const refusedClaim = await reply.send(claim);
      assert.equal(refusedClaim.outcome, "refused", claim);
    }
    assert.equal(provider.sent.length, 1);
  });
});

// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the test passes both, since the pull request reader's answer is not type-checked and a state of either must refuse
async function assertEmptyStateRefused(empty: string | null | undefined) {
  const { reply, provider } = harness({ overrides: { pr: async (number) => ({ number, state: empty, review: "x" }) } });
  const result = await reply.send("{{pr:1.state}}");
  assert.equal(result.outcome, "refused", `a ${JSON.stringify(empty)} state refuses`);
  assert.deepEqual(provider.sent, []);
}

describe("done-when 3: a claim in free text is refused, and the same sentence through placeholders passes", () => {
  test("'#2881 is merged' with no placeholder is refused, with both claims named, and nothing is sent", async () => {
    const { provider, result } = await replyOver({}, "#2881 is merged");
    assert.equal(result.outcome, "refused");
    const { problems } = result;
    assert.equal(problems.length, 2);
    assert.match(problems[0].reason, /"#2881" is a row or pull request number/);
    assert.match(problems[1].reason, /"merged" is a state word/);
    assert.deepEqual(provider.sent, []);
  });

  test("'#{{pr:2881.number}} is {{pr:2881.state}}' passes and says '#2881 is merged' (the positive control)", async () => {
    const { provider, result } = await replyOver({}, "#{{pr:2881.number}} is {{pr:2881.state}}");
    assert.equal(result.outcome, "sent");
    assert.deepEqual(provider.sent.map((message) => message.text), [`#2881 is merged\n\n${STAMP}`]);
  });

  test("a message made only of placeholders and plain words IS sent", async () => {
    const { reply, provider } = harness();
    const placeholdersOnly = await reply.send(PLACEHOLDERS_ONLY);
    assert.equal(placeholdersOnly.outcome, "sent");
    assert.equal(provider.sent[0].text, `#2881 is merged, review APPROVED; 7 ready.\n\n${STAMP}`);
  });

  test("the value a placeholder RENDERS is not judged: 'merged' and '2881' come from a read, and only the writer's own words are free text", async () => {
    const { reply } = harness();
    const rendered = await reply.send("{{pr:2881.state}}");
    assert.equal(rendered.outcome, "sent");
  });
});

describe("done-when 4: text after `My read:` is exempt, and the same text without the marker is not", () => {
  const CLAIM = "I think #2881 is merged, and all 3 checks are green.";

  test("under the marker it is sent, with the marker still in the message so the chairman sees it is an opinion", async () => {
    const { reply, provider } = harness();
    const result = await reply.send(`Here is what I checked: {{pr:2881.state}}.\nMy read: ${CLAIM}`);
    assert.equal(result.outcome, "sent");
    assert.equal(provider.sent[0].text, `Here is what I checked: merged.\nMy read: ${CLAIM}\n\n${STAMP}`);
  });

  test("the same text without the marker is refused", async () => {
    const { reply, provider } = harness();
    const result = await reply.send(`Here is what I checked: {{pr:2881.state}}.\n${CLAIM}`);
    assert.equal(result.outcome, "refused");
    assert.deepEqual(provider.sent, []);
  });

  test("the marker must start a line: 'My read:' in the middle of a sentence exempts nothing", async () => {
    const { reply } = harness();
    const wellClaim = await reply.send(`Well, My read: ${CLAIM}`);
    assert.equal(wellClaim.outcome, "refused");
  });

  test("the exemption starts at the marker and does not reach back: a claim BEFORE it is still refused", async () => {
    const { reply } = harness();
    const mergedFirst = await reply.send(`#2881 is merged.\nMy read: fine.`);
    assert.equal(mergedFirst.outcome, "refused");
  });

  test("placeholders under the marker still resolve, and a failed read there still refuses", async () => {
    const { reply, provider } = harness({ overrides: { pr: async () => { throw new Error("down"); } } });
    const result = await reply.send("My read: it looks like {{pr:2881.state}}.");
    assert.equal(result.outcome, "refused");
    assert.deepEqual(provider.sent, []);
    const fine = harness();
    await fine.reply.send("My read: it looks like {{pr:2881.state}}.");
    assert.equal(fine.provider.sent[0].text, `My read: it looks like merged.\n\n${STAMP}`);
  });
});

describe("done-when 5: the ledger line carries the values it was rendered with", () => {
  test("a sent reply: the placeholders as written and what each said, the time of the reads, the text, the message ref and the message it answered", async () => {
    const { reply, ledger } = harness();
    await reply.send("#{{pr:2881.number}} is {{pr:2881.state}}, {{ready.count}} ready", { replyTo: "77" });
    const [line] = readLedgerLines(ledger.path);
    assert.equal(line.direction, "reply");
    assert.equal(line.status, "replied");
    assert.deepEqual(line.values, { "{{pr:2881.number}}": "2881", "{{pr:2881.state}}": "merged", "{{ready.count}}": "7" });
    assert.equal(line.asOf, "2026-10-02T14:05:30.000Z");
    assert.equal(line.text, `#2881 is merged, 7 ready\n\n${STAMP}`);
    assert.equal(line.providerMessageId, "fake-1");
    assert.equal(line.replyTo, "77");
    assert.equal(line.error, null);
  });

  test("a refused reply writes no line (nothing went out), and the provider is not asked", async () => {
    const { reply, ledger, provider } = harness();
    await reply.send("#2881 is merged");
    assert.deepEqual(readLedgerLines(ledger.path), []);
    assert.deepEqual(provider.sent, []);
  });

  test("a provider that throws: the reply is a `failed` outcome, the line says so with the error REDACTED, and the values are still on it", async () => {
    const { reply, ledger, provider } = harness();
    provider.failNext(new Error("fetch failed for https://api.telegram.org/bot123456:ABCDEFGHIJKLMNOPQRSTUVWXYZabcdef/sendMessage"));
    const result = (await reply.send("{{pr:2881.state}}"));
    assert.equal(result.outcome, "failed");
    const [line] = readLedgerLines(ledger.path);
    assert.equal(line.status, "failed");
    assert.deepEqual(line.values, { "{{pr:2881.state}}": "merged" });
    assert.ok(!JSON.stringify([result, line]).includes("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdef"));
  });

  test("a provider that returns no message ref is a failure, not a send the log claims", async () => {
    const ledger = createLedger({ path: join(scratch, "no-ref.jsonl"), now: () => NOW });
    const reply = createReply({ send: async () => ({}), ledger, readers: fixtureReaders().readers, now: () => NOW });
    const failedOutcome = await reply.send("{{ready.count}}");
    assert.equal(failedOutcome.outcome, "failed");
    assert.equal(readLedgerLines(ledger.path)[0].status, "failed");
  });

  test("a ledger that cannot be written throws to the caller, and is NOT recorded as a failed send (the message went out)", async () => {
    const provider = createFakeProvider();
    const ledger = { append: () => { throw new Error("disk full"); } };
    const reply = createReply({ send: (message) => provider.send(message), ledger, readers: fixtureReaders().readers, now: () => NOW });
    await assert.rejects(() => reply.send("{{ready.count}}"), /disk full/);
    assert.equal(provider.sent.length, 1);
  });

  test("a reply line is invisible to the core: not counted against the hourly cap, and no key state is folded from it (a real send line IS counted: the control)", async () => {
    const { reply, ledger } = harness();
    await reply.send("{{ready.count}}");
    const lines = readLedgerLines(ledger.path);
    assert.deepEqual(deliveredTimestamps(lines), []);
    assert.equal(foldLedger(lines).size, 0);
    assert.equal(deliveredTimestamps([{ key: "k", status: "sent", ts: "2026-10-02T14:05:30.000Z" }]).length, 1);
  });
});

describe("the vocabulary is closed", () => {
  const REFUSED = [
    ["an unknown kind", "{{weather:1.state}}"],
    ["an unknown field", "{{pr:2881.title}}"],
    ["a field of another kind", "{{pr:2881.labels}}"],
    ["an id of the wrong shape", "{{pr:latest.state}}"],
    ["a zero id", "{{pr:0.state}}"],
    ["an id where none is taken", "{{ready:3.count}}"],
    ["no id where one is needed", "{{pr.state}}"],
    ["a unit name that could be a flag", "{{unit:--help.state}}"],
    ["spaces inside the braces", "{{ pr:2881.state }}"],
    ["an unclosed placeholder", "{{pr:2881.state"],
    ["a stray close", "pr:2881.state}}"],
    ["an empty placeholder", "{{}}"],
    ["a prototype key as a kind", "{{constructor:1.state}}"],
  ];
  for (const [what, text] of REFUSED) {
    test(`${what} is refused before any read: ${text}`, async () => {
      const { reply, provider, calls } = harness();
      const result = (await reply.send(text));
      assert.equal(result.outcome, "refused");
      assert.ok(result.problems.length > 0);
      assert.deepEqual(calls, {}, "no reader was asked");
      assert.deepEqual(provider.sent, []);
    });
  }

  test("a refusal for an unknown kind lists the kinds that exist", async () => {
    const { reply } = harness();
    const result = (await reply.send("{{weather:1.state}}"));
    assert.match(result.problems[0].reason, /issue, pr, run, ready, open, last-merge, unit, comment/);
  });

  test("a unit name with dots parses (the field is the LAST segment)", () => {
    const parsed = parsePlaceholders("{{unit:a11ign-work-tick.service.state}}");
    assert.deepEqual(parsed.problems, []);
    assert.equal(parsed.placeholders[0].id, "a11ign-work-tick.service");
    assert.equal(parsed.placeholders[0].field, "state");
    assert.equal(parsed.masked, MASK);
  });
});

describe("the free-text rules, each side of each pattern", () => {
  const CASES: [string, boolean][] = [
    ["#12", true], ["see #12 for it", true], ["# 12", true],
    ["3 rows", true], ["14:05", true], ["3rd", true], ["a11ign is the org", false], ["the a11y-witness tool", false], ["W3C", false],
    ["two rows", true], ["twenty", true], ["a dozen", true], ["no one is waiting", false], ["this one", false], ["Zero", true],
    ["merged", true], ["MERGED", true], ["it is green", true], ["red", true], ["passing", true], ["passed", true], ["failed", true], ["failing", true],
    ["done", true], ["closed", true], ["approved", true],
    ["emerged", false], ["reddish", false], ["undone", false], ["greenfield", false], ["I am looking into it now", false], ["Waiting on a reply", false],
  ];
  for (const [text, refused] of CASES) {
    test(`${JSON.stringify(text)} is ${refused ? "refused" : "allowed"}`, async () => {
      const { reply, provider } = harness();
      const result = await reply.send(text);
      assert.equal(result.outcome, refused ? "refused" : "sent");
      assert.equal(provider.sent.length, refused ? 0 : 1);
    });
  }

  test("a repeated claim is named once", async () => {
    const result = (await harness().reply.send("merged merged merged"));
    assert.equal(result.problems.length, 1);
  });

  test("an empty or non-string reply is refused", async () => {
    for (const empty of ["", "  \n ", undefined, 7]) {
      const refusedEmpty = await harness().reply.send(empty);
      assert.equal(refusedEmpty.outcome, "refused");
    }
  });

  test("a message too long once the facts are in is refused, not cut: the stamp and the link are what a cut would lose", async () => {
    const { reply, provider } = harness({ overrides: {}, maxText: 40 });
    const result = (await reply.send("{{comment:5.quote}}"));
    assert.equal(result.outcome, "refused");
    assert.match(result.problems[0].reason, /over the 40/);
    assert.deepEqual(provider.sent, []);
  });

  test("prepareReply alone sends nothing and reports the facts and the time", async () => {
    const { readers } = fixtureReaders();
    const prepared = (await prepareReply("{{pr:1.state}}", { readers, now: () => NOW }));
    assert.deepEqual([prepared.outcome, prepared.at, prepared.values], ["checked", NOW, { "{{pr:1.state}}": "merged" }]);
  });
});
