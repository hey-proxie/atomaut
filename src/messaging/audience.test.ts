import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";

import { compareCodeUnits } from "../lib/code-unit-order.ts";
import { present } from "../lib/present.ts";
import type { AudiencePolicy, OutgoingText, PlanOptions } from "./audience.types.ts";
import { parseMessagingConfig } from "./config.ts";
import { MessagingConfigRefusalError } from "./config/refusal.ts";
import { createMessenger } from "./core.ts";
import { DEFAULT_CONFIG, resolveConfig } from "./core/config.ts";
import { planNotification } from "./core/plan.ts";
import { createLedger, readLedgerLines } from "./ledger/ledger.ts";
import { ConformanceError } from "./providers/conformance-error.ts";
import { createFakeProvider } from "./providers/fake-provider.ts";
import type { OutgoingMessage, SentRecord } from "./providers/fake-provider.types.ts";
import { runProviderConformance } from "./providers/provider-contract.ts";
import type { MessagingProvider } from "./providers/provider-contract.types.ts";
import { AUDIENCE } from "./providers/provider-contract/audience.ts";
import { EVENT_KINDS } from "./watch/event.ts";
import { HOST_SOURCES } from "./watch/sources.ts";

const START = Date.parse("2026-10-10T09:00:00Z");
const EVERY_ASK_KIND = ["request"];

const scratch = mkdtempSync(join(tmpdir(), "messaging-audience-"));
after(() => rmSync(scratch, { recursive: true, force: true }));
const ledgerCounter = { next: 0 };

/**
 * The in-memory provider that declares one destination (the chairman's chat only) or two (a channel of its own), and the asks' record off: the pinned list is a message of its own.
 * @param destinations how many destinations the provider declares
 */
const providerWith = (destinations: 1 | 2) => createFakeProvider({ capabilities: { destinations, edit: false, pin: false } });

async function assertAnnouncementActionsRefused(destinations: 1 | 2) {
  const provider = providerWith(destinations);
  await assert.rejects(() => provider.send({ text: "told", audience: AUDIENCE.announcement, actions: [{ label: "Yes", data: "yes" }] }), /one-way and carries no actions/);
  assert.equal(provider.sent.length, 0, "nothing was sent");
  await provider.send({ text: "asked", audience: AUDIENCE.ask, actions: [{ label: "Yes", data: "yes" }] });
  assert.equal(provider.sent.length, 1, "the positive control: the same buttons on an ask are drawn");
  assert.equal(present(provider.sent[0].actions, "the buttons of the ask").length, 1);
}

async function assertClearFollowsItsDestination(destinations: 1 | 2) {
  const provider = providerWith(destinations);
  const run = messengerOver(provider, { kinds: { incident: { holdDownMs: 0 } } });
  await run.tick([event("incident")]);
  const [cleared] = await run.tick([event("incident", { resolved: true, firstSeenAt: START + 1 })]);
  assert.equal(cleared.action, "cleared", "the positive control: the clear was delivered, not failed");
  const [original, clear] = provider.sent;
  const expected = destinations === 2 ? "announcement" : "ask";
  assert.deepEqual([original.destination, clear.destination], [expected, expected]);
  assert.equal(clear.replyTo !== undefined, destinations === 1);
}

/**
 * A messenger over `provider`, with the clock fixed at START so a kind's hold-down is the only thing that can delay a send.
 * @param provider the provider the messenger sends through
 * @param config the configuration, if one differs from the default
 */
function messengerOver(provider: MessagingProvider, config?: Parameters<typeof resolveConfig>[0]) {
  const path = join(scratch, `ledger-${(ledgerCounter.next += 1)}.jsonl`);
  const messenger = createMessenger({ provider, ledger: createLedger({ path, now: () => START }), now: () => START, config });
  return { tick: (events: unknown[]) => messenger.tick(events), lines: () => readLedgerLines(path) };
}

/**
 * A request's key carries its row (`#1`), since an ask with no row is refused at send.
 * @param kind the kind of the event
 * @param more the fields that replace the defaults
 */
function event(kind: string, more: Record<string, unknown> = {}) {
  const row = kind === "request" ? "#1" : "";
  return { key: `${kind}:audience-test${row}`, kind, severity: "info", firstSeenAt: START, text: `a ${kind} the chairman is told`, links: [], ...more };
}

async function routedTo(provider: MessagingProvider, sent: SentRecord[]) {
  const run = messengerOver(provider);
  const decisions = await run.tick([event("request"), event("release")]);
  assert.deepEqual(decisions.map((decision) => decision.action), ["sent", "sent"], "the positive control: both were sent");
  return sent.map((message) => message.destination);
}

describe("each kind declares its audience, and the plan carries it", () => {
  test("request is the only ask; every other kind is an announcement -- and no kind is left undeclared", () => {
    const declared: Record<string, string | undefined> = Object.fromEntries(Object.entries(DEFAULT_CONFIG.kinds).map(([kind, policy]) => [kind, (policy as AudiencePolicy).audience]));
    const asks = Object.keys(declared).filter((kind) => declared[kind] === "ask").toSorted(compareCodeUnits);
    assert.deepEqual(declared, {
      request: "ask", incident: "announcement", summary: "announcement", release: "announcement", milestone: "announcement", watch: "announcement",
    });
    assert.deepEqual(Object.keys(declared).toSorted(compareCodeUnits), [...EVENT_KINDS].toSorted(compareCodeUnits));
    assert.deepEqual(asks, EVERY_ASK_KIND);
  });

  test("planNotification carries the audience of the event's kind on a send, and only on a send", () => {
    const config = resolveConfig();
    const plan = (kind: string, { resolved = false }: PlanOptions = {}) =>
      planNotification({ key: "k", kind, severity: "info", firstSeenAt: START, text: "t", links: [], resolved, state: "", actions: [] }, undefined, { nowMs: START, config });
    assert.deepEqual(plan("request"), { action: "send", kind: "first", audience: "ask" });
    assert.deepEqual(plan("release"), { action: "send", kind: "first", audience: "announcement" });
    assert.deepEqual(plan("request", { resolved: true }), { action: "none", why: "resolved-before-sent" }, "a plan that sends nothing names no audience");
  });
});

describe("A11-503: a stall is not a message kind, and the watch has no stall source", () => {
  test("EVENT_KINDS has no stall, the core declares no stall audience, and no host source is the stall source", () => {
    assert.equal(EVENT_KINDS.includes("stall"), false);
    assert.equal(Object.hasOwn(DEFAULT_CONFIG.kinds, "stall"), false);
    assert.deepEqual(HOST_SOURCES.map((source) => source.name), ["incidents"]);
  });

  test("a stall event is refused at the event door, so nothing is sent and a release beside it still goes (the positive control)", async () => {
    const provider = createFakeProvider({ capabilities: { edit: false, pin: false } });
    const run = messengerOver(provider);
    const decisions = await run.tick([event("stall", { key: "stall:no-merge" }), event("release")]);
    assert.deepEqual(decisions.map((decision) => decision.action), ["invalid", "sent"]);
    assert.deepEqual(provider.sent.map((message) => message.audience), ["announcement"], "only the release reached the chairman");
    assert.match(String(run.lines()[0].error), /event\.kind: "stall" is not one of/);
  });
});

describe("a kind with no audience is refused at send, never defaulted", () => {
  test("nothing is sent, the line names the kind, and a declared kind beside it still goes (the positive control)", async () => {
    const provider = createFakeProvider({ capabilities: { edit: false, pin: false } });
    const run = messengerOver(provider, { kinds: { request: { audience: undefined } } });
    const decisions = await run.tick([event("request"), event("release")]);
    assert.deepEqual(decisions.map((decision) => decision.action), ["invalid", "sent"]);
    assert.equal(provider.sent.length, 1, "only the declared kind was sent");
    assert.equal(provider.sent[0].audience, "announcement");
    const refusal = run.lines().find((line) => line.status === "invalid");
    assert.match(String(refusal?.error), /^alert not sent: kind "request" declares no audience/, "the line names the kind and begins as every refusal of an ask does");
    assert.equal(refusal?.key, "request:audience-test#1");
  });

  test("an audience that is neither ask nor announcement is refused the same way, not passed through", async () => {
    const provider = createFakeProvider({ capabilities: { edit: false, pin: false } });
    const run = messengerOver(provider, { kinds: { release: { audience: "everyone" } } });
    const [decision] = await run.tick([event("release")]);
    assert.equal(decision.action, "invalid");
    assert.deepEqual(provider.sent, []);
    assert.match(String(run.lines()[0].error), /kind "release" declares no audience/);
  });
});

describe("routing: with one destination both audiences reach the same chat, with two each reaches its own", () => {

  test("only chairmanFile (no announcements chat): both audiences go to the chairman chat, exactly as today", async () => {
    const provider = providerWith(1);
    assert.equal(provider.capabilities.destinations, 1, "a provider with one destination says so");
    assert.deepEqual(await routedTo(provider, provider.sent), ["ask", "ask"]);
  });

  test("with both files: the ask goes to the chairman chat and the announcement to the channel", async () => {
    const provider = providerWith(2);
    assert.equal(provider.capabilities.destinations, 2);
    assert.deepEqual(await routedTo(provider, provider.sent), ["ask", "announcement"]);
  });

  test("CONTROL: the routing assertion goes red when the audience is ignored", async () => {
    const real = providerWith(2);
    const deaf = { ...real, send: (message: OutgoingText) => real.send({ ...message, audience: undefined }) };
    const destinations = await routedTo(deaf, real.sent);
    assert.notDeepEqual(destinations, ["ask", "announcement"], "an ignored audience sends the announcement to the ask chat, and the test above would have failed");
    assert.deepEqual(destinations, ["ask", "ask"]);
  });
});

describe("an announcement is one-way", () => {
  test("an announcement with actions is refused by the provider, in either configuration, and nothing is sent", async () => {
    for (const destinations of [1, 2] as const) await assertAnnouncementActionsRefused(destinations);
  });

  test("through the core: an announcement that carries actions is a recorded failure, and the ask beside it is unharmed", async () => {
    const provider = providerWith(2);
    const actions = [{ label: "Yes", data: "yes" }];
    const run = messengerOver(provider);
    const decisions = await run.tick([event("release", { actions }), event("request", { actions })]);
    assert.deepEqual(decisions.map((decision) => decision.action), ["failed", "sent"]);
    assert.deepEqual(provider.sent.map((message) => message.destination), ["ask"], "the announcement never reached the channel");
    assert.match(String(run.lines().find((line) => line.status === "failed")?.error), /one-way and carries no actions/);
  });

  test("a reply into the channel is refused; the same reply with no channel threads, as an incident's cleared always did", async () => {
    const withChannel = providerWith(2);
    await assert.rejects(() => withChannel.send({ text: "cleared", audience: AUDIENCE.announcement, replyTo: "fake-1" }), /one-way and carries no replyTo/);
    assert.deepEqual(withChannel.sent, []);
    const single = providerWith(1);
    await single.send({ text: "cleared", audience: AUDIENCE.announcement, replyTo: "fake-1" });
    assert.equal(single.sent[0].replyTo, "fake-1");
  });

  test("an incident's 'cleared' in the channel stands alone (no replyTo) and goes there; in one chat it threads as before", async () => {
    for (const destinations of [2, 1] as const) await assertClearFollowsItsDestination(destinations);
  });

  test("the ledger records which audience each line was for", async () => {
    const run = messengerOver(providerWith(2));
    await run.tick([event("request"), event("release")]);
    assert.deepEqual(run.lines().map((line) => [line.key, line.audience]), [["request:audience-test#1", "ask"], ["release:audience-test", "announcement"]]);
  });
});

describe("the contract holds a provider to the audience", () => {
  test("the fake (with and without a channel) passes, and the audience checks RAN", async () => {
    const providers = [createFakeProvider({ capabilities: { edit: false, pin: false } }), createFakeProvider({ capabilities: { destinations: 2, edit: false, pin: false } })];
    for (const provider of providers) {
      const { passed } = await runProviderConformance(provider);
      for (const check of ["audience-is-honoured", "unknown-audience-is-refused", "announcement-refuses-actions", "announcement-reply-to-follows-its-destination"]) {
        assert.ok(passed.includes(check), `${check} did not run for destinations=${provider.capabilities.destinations}`);
      }
    }
  });

  test("FAILS a provider that ignores the audience, and one that lets a channel announcement carry actions or a reply", async () => {
    const failedChecks = async (provider: unknown) => {
      try {
        await runProviderConformance(provider);
        return assert.fail("expected a ConformanceError and there was none");
      } catch (error) {
        if (error instanceof ConformanceError) return error.failures.map((failure) => failure.check).toSorted(compareCodeUnits);
        throw error;
      }
    };
    const real = createFakeProvider({ capabilities: { destinations: 2, edit: false, pin: false } });
    const ignores = { ...real, send: async (message: OutgoingMessage) => ({ ...(await real.send({ ...message, audience: undefined })) }) };
    assert.deepEqual(await failedChecks(ignores), ["announcement-refuses-actions", "announcement-reply-to-follows-its-destination", "audience-is-honoured", "unknown-audience-is-refused"]);
    const permissive = createFakeProvider({ capabilities: { destinations: 2, edit: false, pin: false } });
    const noOneWay = { ...permissive, send: async (message: OutgoingMessage) => permissive.send({ text: message.text, silent: message.silent, audience: message.audience }) };
    assert.deepEqual(await failedChecks(noOneWay), ["announcement-refuses-actions", "announcement-reply-to-follows-its-destination"]);
    const unknownOk = { ...real, send: async (message: OutgoingMessage) => real.send({ ...message, audience: message.audience === "everyone" ? "ask" : message.audience }) };
    assert.deepEqual(await failedChecks(unknownOk), ["unknown-audience-is-refused"]);
  });

  test("a provider that declares more destinations than there are audiences fails the shape check", async () => {
    const odd = createFakeProvider({ capabilities: { destinations: 3, edit: false, pin: false } });
    await assert.rejects(() => runProviderConformance(odd), (error: unknown) => error instanceof ConformanceError
      && error.failures.some((failure) => failure.check === "capabilities-shape" && /destinations/.test(failure.message)));
  });
});

describe("messaging.announcementsFile is the second destination, optional, and a secret reference like chairmanFile", () => {
  const HOME = join(scratch, "home");
  const base = { provider: "telegram", tokenFile: "~/.config/agent-org/telegram-token", chairmanFile: "~/.config/agent-org/telegram-chairman.json" };
  const parse = (messaging: Record<string, unknown>) => {
    const config = parseMessagingConfig({ messaging: { ...base, ...messaging } }, { home: HOME, root: scratch });
    assert.ok(config.enabled, "a declared messaging key is on");
    return config;
  };

  test("absent is null (one destination); present resolves under ~/.config/agent-org like chairmanFile", () => {
    assert.equal(parse({}).announcementsFile, null);
    assert.equal(parse({ announcementsFile: "~/.config/agent-org/telegram-announcements.json" }).announcementsFile, join(HOME, ".config/agent-org/telegram-announcements.json"));
  });

  test("a path outside the secret directory, an empty string and a non-string are each a named refusal", () => {
    for (const bad of ["/etc/shadow", "~/.config/elsewhere/announcements.json", "", 7, null]) {
      assert.throws(() => parse({ announcementsFile: bad }), (error: unknown) => error instanceof MessagingConfigRefusalError && error.field === "messaging.announcementsFile", String(bad));
    }
  });

  test("the key is known: it is not refused as an unknown key, and a misspelling still is", () => {
    assert.doesNotThrow(() => parse({ announcementsFile: "~/.config/agent-org/telegram-announcements.json" }));
    assert.throws(() => parse({ announcementFile: "~/.config/agent-org/x.json" }), (error: unknown) => error instanceof MessagingConfigRefusalError && /unknown key/.test(error.message));
  });
});
