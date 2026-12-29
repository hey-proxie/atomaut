// @ts-check

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { MESSAGING_AUDIENCE_MISUSE_KIND } from "../failures/failure-ledger.ts";
import { testEach } from "../lib/test-each.ts";
import { harness, HOUR, incident, MINUTE, START } from "./core-fixture.ts";
import { HALF } from "./ledger/audit.ts";

/**
 * An announcement, held past its hold-down so the first observation is due (the default incident hold is 30 minutes).
 * @param more fields that override the defaults
 */
function announcement(more: Record<string, unknown> = {}) {
  return incident({ firstSeenAt: START - 2 * HOUR, ...more });
}

describe("the audience guard refuses an announcement that asks, before any send (agent-org#1222, a11ign#5112)", () => {
  test("positive control: a plain announcement with the guard ON is sent", async () => {
    const run = harness({ refuses: true });
    const [decision] = await run.tick([announcement({ key: "incident:trunk", text: "trunk is red" })]);
    assert.equal(decision.action, "sent");
    assert.equal(run.provider.sent.length, 1);
  });

  test("'Can you power it on?' is refused: nothing is sent, and the ledger holds the refusal", async () => {
    const run = harness({ refuses: true });
    const [decision] = await run.tick([announcement({ key: "incident:power", text: "Can you power it on?" })]);
    assert.equal(decision.action, "invalid");
    assert.equal(run.provider.sent.length, 0, "a refused announcement reaches no provider");
    const [line] = run.lines();
    assert.equal(line.status, "invalid");
    assert.equal(line.misuse, HALF.question);
    assert.match(String(line.error), /needs:chairman/, "the refusal names the remedy");
    assert.match(String(line.error), /#3409/);
  });

  testEach("an announcement that asks is refused, however the rest reads", [
    { name: "a line ends in '?'", key: "incident:fix", text: "Trunk is red again.\nIs it fixed?" },
    { name: "a request marker outside a release key", key: "incident:rota", text: "rota gap, needs:chairman today" },
  ], async (scenario) => {
    const run = harness({ refuses: true });
    const [decision] = await run.tick([announcement({ key: scenario.key, text: scenario.text })]);
    assert.equal(decision.action, "invalid");
    assert.equal(run.provider.sent.length, 0);
  });

  test("a release quoting answer:ceo is NOT refused, and its text is the same bytes as with the guard OFF", async () => {
    const text = "v1.2 is out; its answer:ceo label was removed";
    const on = harness({ refuses: true });
    const off = harness({ refuses: false });
    const [decisionOn] = await on.tick([announcement({ key: "release:v1.2", kind: "release", text, firstSeenAt: START })]);
    const [decisionOff] = await off.tick([announcement({ key: "release:v1.2", kind: "release", text, firstSeenAt: START })]);
    assert.equal(decisionOn.action, "sent");
    assert.equal(decisionOff.action, "sent");
    assert.equal(on.provider.sent.length, 1, "positive control: the release went out");
    assert.equal(on.provider.sent[0].text, off.provider.sent[0].text, "the guard changes nothing for a release");
    assert.deepEqual(on.misuses, []);
  });

  test("a release whose notes use 'reply' and end in '?' is sent; the same word outside a release is refused", async () => {
    const run = harness({ refuses: true });
    const [release] = await run.tick([announcement({ key: "release:v1.3", kind: "release", text: "v1.3 is out: a reply that quotes a NOT CONVINCED verdict is no longer read as the verdict. Why?", firstSeenAt: START })]);
    assert.equal(release.action, "sent");
    const [milestone] = await run.tick([announcement({ key: "milestone:v1.3", kind: "milestone", text: "Milestone 9: reply here", firstSeenAt: START })]);
    assert.equal(milestone.action, "invalid", "positive control: 'reply' outside a release is still refused");
    assert.equal(run.provider.sent.length, 1, "only the release went out");
  });

  test("a plain announcement is delivered byte-for-byte as it is with the guard OFF", async () => {
    const event = announcement({ key: "incident:trunk", text: "trunk is red" });
    const on = harness({ refuses: true });
    const off = harness({ refuses: false });
    await on.tick([event]);
    await off.tick([event]);
    assert.equal(on.provider.sent.length, 1);
    assert.deepEqual(on.provider.sent, off.provider.sent);
    assert.deepEqual(on.misuses, []);
  });
});

describe("the audience guard refuses an announcement that asks, before any send (agent-org#1222, a11ign#5112)", () => {
  test("with the guard OFF (the default), 'Can you power it on?' is sent as it always was", async () => {
    const run = harness();
    const [decision] = await run.tick([announcement({ key: "incident:power", text: "Can you power it on?" })]);
    assert.equal(decision.action, "sent");
    assert.equal(run.provider.sent.length, 1);
    assert.equal(run.misuses.length, 0, "the flag OFF reports nothing");
  });

  test("the same refused text across 5 ticks writes ONE refusal line and ONE failure-ledger event", async () => {
    const run = harness({ refuses: true });
    const event = announcement({ key: "incident:power", text: "Can you power it on?" });
    const actions: string[] = [];
    for (let tick = 0; tick < 5; tick += 1) {
      actions.push(await actionOfTick(run, event));
      run.clock.advance(MINUTE);
    }
    assert.deepEqual(actions, ["invalid", "duplicate", "duplicate", "duplicate", "duplicate"]);
    assert.equal(run.lines().filter((line) => line.status === "invalid").length, 1);
    assert.equal(run.misuses.length, 1);
  });

  test("a restart does not write the refusal again: the ledger is the memory", async () => {
    const run = harness({ refuses: true });
    const event = announcement({ key: "incident:power", text: "Can you power it on?" });
    await run.tick([event]);
    run.restart();
    const [decision] = await run.tick([event]);
    assert.equal(decision.action, "duplicate");
    assert.equal(run.lines().filter((line) => line.status === "invalid").length, 1);
  });

  test("the failure-ledger event is under the existing kind, and names the held key", async () => {
    const run = harness({ refuses: true });
    await run.tick([announcement({ key: "incident:power", text: "Can you power it on?" })]);
    assert.equal(run.misuses.length, 1);
    assert.equal(run.misuses[0].classKey, MESSAGING_AUDIENCE_MISUSE_KIND);
    assert.match(run.misuses[0].ref, /^incident:power announcement-question "Can you power it on\?"$/);
  });
});

async function actionOfTick(run: ReturnType<typeof harness>, event: unknown) {
  const [decision] = await run.tick([event]);
  return decision.action;
}
