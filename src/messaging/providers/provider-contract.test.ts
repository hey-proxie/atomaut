// @ts-check

import assert from "node:assert/strict";
import { test } from "node:test";

import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { withoutKeys } from "../../lib/values/without-keys.ts";
import { ConformanceError } from "./conformance-error.ts";
import { createFakeProvider, FULL_CAPABILITIES } from "./fake-provider.ts";
import type { EditChange } from "./fake-provider.types.ts";
import { runProviderConformance } from "./provider-contract.ts";
import type { BrokenOverride, ConformanceSkip } from "./provider-contract.types.ts";

/**
 * The checks of messaging contract 1.2 (HEY-68), sorted.
 * A suite that accepts everything passes the fake too, so each way a provider can be wrong is built as a deliberately broken provider that the suite must reject by name.
 * A provider written before the two capabilities existed declares neither key at all, and is held to the same.
 * The provider that returns one `messageRef` for every message declares neither edit nor pin: the fake can find no message called "always", which is not the fault that test is about.
 */
const CHECKS_OF_1_2 = new Set(["duplex-declares-interrupt", "identity-shape", "interrupt-stops-a-send", "spoken-form-is-enforced"]);
/** What is in `skipped` besides 1.2's checks, which have their own tests below. */
const skippedBefore12 = (skipped: ConformanceSkip[]) => skipped.filter(({ check }) => !CHECKS_OF_1_2.has(check));

/** @param provider @returns {Promise<string[]>} the names of the checks that failed */
async function failedChecks(provider: unknown): Promise<string[]> {
  try {
    await runProviderConformance(provider);
    return [];
  } catch (error) {
    assert.ok(error instanceof ConformanceError, `expected a ConformanceError, got ${error}`);
    return error.failures.map((failure) => failure.check);
  }
}

/**
 * A provider with one behaviour broken, wrapping a working fake.
 * @param override the members that replace the working fake's, given that fake
 */
function broken(override: BrokenOverride) {
  const real = createFakeProvider();
  return { ...real, ...override(real) };
}

test("the fake provider passes, and every check actually RAN (so 'passes' is not 'skipped everything')", async () => {
  const everything = createFakeProvider({ capabilities: { spoken: true, duplex: "full" }, interruptible: true, identity: { from: "room" } });
  const { passed, skipped } = await runProviderConformance(everything);
  assert.deepEqual(skipped, []);
  assert.deepEqual(passed.toSorted(compareCodeUnits), [
    "actions-are-accepted", "announcement-refuses-actions", "announcement-reply-to-follows-its-destination", "audience-is-honoured",
    "capabilities-shape", "duplex-declares-interrupt", "edit-changes-a-sent-message", "edit-refuses-empty-and-overlong-text",
    "empty-text-is-refused", "identity", "identity-shape", "interrupt-stops-a-send", "max-text-is-accepted-at-the-limit",
    "max-text-is-enforced", "message-refs-are-distinct", "pin-is-accepted", "poll-returns-updates-and-honours-abort", "reply-to-is-accepted",
    "send-returns-message-ref", "silent-is-honoured", "spoken-form-is-enforced", "unknown-audience-is-refused",
  ]);
});

test("a provider that declares fewer capabilities passes, and the checks it is not asked for are skipped WITH a reason", async () => {
  const plain = createFakeProvider({ capabilities: { silent: false, buttons: false, replies: false, conversation: false } });
  const { passed, skipped } = await runProviderConformance(plain);
  assert.ok(passed.includes("silent-is-honoured"), "a provider that cannot be silent must say so, and is held to saying it");
  assert.deepEqual(skippedBefore12(skipped).map((entry) => entry.check).toSorted(compareCodeUnits), [
    "actions-are-accepted", "announcement-refuses-actions", "announcement-reply-to-follows-its-destination",
    "poll-returns-updates-and-honours-abort", "reply-to-is-accepted",
  ]);
  for (const entry of skipped) assert.match(entry.reason, /is not declared/);
});

test("a provider that declares neither edit nor pin passes, and their three checks are SKIPPED with the reason, never passed", async () => {
  const neither = createFakeProvider({ capabilities: { edit: false, pin: false } });
  const { passed, skipped } = await runProviderConformance(neither);
  const asked = ["edit-changes-a-sent-message", "edit-refuses-empty-and-overlong-text", "pin-is-accepted"];
  assert.deepEqual(skippedBefore12(skipped).map((entry) => entry.check).toSorted(compareCodeUnits), asked);
  assert.deepEqual(skippedBefore12(skipped).map((entry) => entry.reason).toSorted(compareCodeUnits), ["capabilities.edit is not declared", "capabilities.edit is not declared", "capabilities.pin is not declared"]);
  for (const check of asked) assert.equal(passed.includes(check), false, `${check} was skipped and must not also be a pass`);
  const older = withoutKeys(FULL_CAPABILITIES, "edit", "pin");
  const olderRun = await runProviderConformance(broken(() => ({ capabilities: older })));
  assert.deepEqual(skippedBefore12(olderRun.skipped).map((entry) => entry.check).toSorted(compareCodeUnits), asked);
});

test("FAILS a provider that declares edit and cannot, that says an edit changed nothing, or that names another message", async () => {
  assert.deepEqual(await failedChecks(broken(() => ({ edit: undefined }))), ["edit-changes-a-sent-message"]);
  const neverChanged = broken((real) => ({ edit: async (arguments_: EditChange) => ({ ...(await real.edit?.(arguments_)), unchanged: true }) }));
  assert.deepEqual(await failedChecks(neverChanged), ["edit-changes-a-sent-message"]);
  const wrongRef = broken((real) => ({ edit: async (arguments_: EditChange) => ({ ...(await real.edit?.(arguments_)), messageRef: "elsewhere" }) }));
  assert.deepEqual(await failedChecks(wrongRef), ["edit-changes-a-sent-message"]);
});

test("FAILS an edit that accepts empty or over-long text, and a pin that is missing or names another message", async () => {
  const lax = broken((real) => ({ edit: async ({ messageRef, text }: EditChange) => (text === "" || text.length > real.capabilities.maxText ? { messageRef, unchanged: false } : real.edit?.({ messageRef, text })) }));
  assert.deepEqual(await failedChecks(lax), ["edit-refuses-empty-and-overlong-text"]);
  assert.deepEqual(await failedChecks(broken(() => ({ pin: undefined }))), ["pin-is-accepted"]);
  assert.deepEqual(await failedChecks(broken(() => ({ pin: async () => ({ messageRef: "elsewhere" }) }))), ["pin-is-accepted"]);
});

test("FAILS a declaration of edit or pin that is not a boolean", async () => {
  const failedOnEdit = await failedChecks(broken(() => ({ capabilities: { ...FULL_CAPABILITIES, edit: "yes" } })));
  assert.ok(failedOnEdit.includes("capabilities-shape"));
  const failedOnPin = await failedChecks(broken(() => ({ capabilities: { ...FULL_CAPABILITIES, pin: 1 } })));
  assert.ok(failedOnPin.includes("capabilities-shape"));
});

test("the fake provider's edit rewrites what the chairman would read, and its pin adds to the pinned list once", async () => {
  const fake = createFakeProvider();
  const { messageRef } = await fake.send({ text: "ask: publish?" });
  assert.deepEqual(await fake.edit({ messageRef, text: "ticked: ask: publish? — published" }), { messageRef, unchanged: false });
  assert.equal(fake.sent[0].text, "ticked: ask: publish? — published");
  assert.deepEqual(fake.edits, [{ messageRef, from: "ask: publish?", to: "ticked: ask: publish? — published" }]);
  assert.deepEqual(await fake.edit({ messageRef, text: "ticked: ask: publish? — published" }), { messageRef, unchanged: true });
  assert.equal(fake.edits.length, 1, "an edit that changed nothing is not recorded as one");
  await fake.pin({ messageRef });
  await fake.pin({ messageRef });
  assert.deepEqual(fake.pinned, [messageRef]);
  await assert.rejects(() => fake.edit({ messageRef: "fake-99", text: "x" }), RangeError);
  await assert.rejects(() => fake.pin({ messageRef: "fake-99" }), RangeError);
});

test("FAILS a provider that drops `silent`", async () => {
  const drops = broken((real) => ({ send: async (message) => ({ ...(await real.send({ ...message, silent: false })), silent: false }) }));
  assert.deepEqual(await failedChecks(drops), ["silent-is-honoured"]);
});

test("FAILS a provider that is silent when it was not asked to be", async () => {
  const always = broken((real) => ({ send: async (message) => ({ ...(await real.send(message)), silent: true }) }));
  assert.deepEqual(await failedChecks(always), ["silent-is-honoured"]);
});

test("FAILS a provider that ignores `maxText`", async () => {
  const ignores = broken((real) => ({ send: async (message) => ({ messageRef: `ref-${message.text.length}-${Math.random()}`, silent: real.capabilities.silent && message.silent === true }) }));
  const failed = await failedChecks(ignores);
  assert.ok(failed.includes("max-text-is-enforced"), `failed: ${failed}`);
  assert.equal(failed.includes("max-text-is-accepted-at-the-limit"), false, "it still delivers at the limit; only the refusal is missing");
});

test("FAILS a provider that returns no `messageRef`", async () => {
  const none = broken((real) => ({ send: async (message) => { const sent = await real.send(message); return { silent: sent.silent }; } }));
  const failed = await failedChecks(none);
  assert.ok(failed.includes("send-returns-message-ref"));
  assert.ok(failed.includes("message-refs-are-distinct"));
});

test("FAILS a provider that returns the same `messageRef` for two messages", async () => {
  const same = broken((real) => ({
    send: async (message) => ({ ...(await real.send(message)), messageRef: "always" }),
    capabilities: { ...FULL_CAPABILITIES, edit: false, pin: false },
  }));
  assert.deepEqual(await failedChecks(same), ["message-refs-are-distinct"]);
});

test("FAILS a provider that accepts an empty text", async () => {
  const accepts = broken((real) => ({ send: async (message) => message.text === "" ? { messageRef: "empty", silent: false } : real.send(message) }));
  assert.deepEqual(await failedChecks(accepts), ["empty-text-is-refused"]);
});

test("FAILS a provider that declares conversation and cannot poll, or whose poll ignores an aborted signal", async () => {
  const noPoll = broken(() => ({ poll: undefined }));
  assert.deepEqual(await failedChecks(noPoll), ["poll-returns-updates-and-honours-abort"]);
  const ignoresAbort = broken(() => ({ poll: () => new Promise(() => {}) }));
  assert.deepEqual(await failedChecks(ignoresAbort), ["poll-returns-updates-and-honours-abort"]);
});

test("FAILS a malformed declaration, and a value that is not a provider at all", async () => {
  const failedOnMaxText = await failedChecks(broken(() => ({ capabilities: { ...FULL_CAPABILITIES, maxText: 0 } })));
  assert.ok(failedOnMaxText.includes("capabilities-shape"));
  const failedOnSilent = await failedChecks(broken(() => ({ capabilities: { ...FULL_CAPABILITIES, silent: "yes" } })));
  assert.ok(failedOnSilent.includes("capabilities-shape"));
  const failedOnIdentity = await failedChecks(broken(() => ({ id: "" })));
  assert.ok(failedOnIdentity.includes("identity"));
  assert.deepEqual(await failedChecks({}), ["provider-object"]);
  assert.deepEqual(await failedChecks(null), ["provider-object"]);
});

test("one run reports EVERY way a provider is wrong, not just the first", async () => {
  const everything = broken(() => ({ send: async () => ({ messageRef: "same" }) }));
  const failed = await failedChecks(everything);
  for (const check of ["silent-is-honoured", "message-refs-are-distinct", "max-text-is-enforced", "empty-text-is-refused"]) {
    assert.ok(failed.includes(check), `${check} missing from ${failed}`);
  }
});

test("1.2: a provider with no 1.2 member passes, each new check skipped with its reason", async () => {
  const { passed, skipped } = await runProviderConformance(createFakeProvider());
  assert.deepEqual(skipped, [
    { check: "spoken-form-is-enforced", reason: "capabilities.spoken is not declared" },
    { check: "interrupt-stops-a-send", reason: "interrupt is not declared" },
    { check: "duplex-declares-interrupt", reason: "capabilities.duplex is not declared" },
    { check: "identity-shape", reason: "identity is not declared" },
  ]);
  for (const check of CHECKS_OF_1_2) assert.equal(passed.includes(check), false, `${check} was skipped and must not also be a pass`);
});

/** A send of `maxText` characters takes this long, longer than the suite waits for an interrupted one. */
const SLOW_SEND_MS = 1500;

test("1.2: spoken and interrupt are checked, and each runs on a provider that declares it", async () => {
  const voice = createFakeProvider({ capabilities: { spoken: true }, interruptible: true, sendMs: SLOW_SEND_MS });
  const { passed } = await runProviderConformance(voice);
  assert.ok(passed.includes("spoken-form-is-enforced") && passed.includes("interrupt-stops-a-send"), passed.join(", "));
  assert.equal(voice.interrupts, 2, "once with a send in flight and once with none");
});

test("1.2: a provider that ignores spoken fails, and so does one that refuses what core would say in its place", async () => {
  const deaf = createFakeProvider();
  assert.deepEqual(await failedChecks({ ...deaf, capabilities: { ...deaf.capabilities, spoken: true } }), ["spoken-form-is-enforced"]);
  const voice = createFakeProvider({ capabilities: { spoken: true } });
  const urlsOnly = { ...voice, send: (message: Parameters<typeof voice.send>[0]) => (message.text.includes("as of") ? deaf.send(message) : voice.send(message)) };
  assert.deepEqual(await failedChecks(urlsOnly), ["spoken-form-is-enforced"], "it takes the stamp");
  const overStrict = { ...voice, send: (message: Parameters<typeof voice.send>[0]) => (message.text === "see" ? Promise.reject(new Error("too short")) : voice.send(message)) };
  assert.deepEqual(await failedChecks(overStrict), ["spoken-form-is-enforced"]);
});

test("1.2: a provider whose interrupt does not stop a send fails", async () => {
  const unstoppable = createFakeProvider({ interruptible: true, sendMs: SLOW_SEND_MS });
  assert.deepEqual(await failedChecks({ ...unstoppable, interrupt: async () => {} }), ["interrupt-stops-a-send"]);
});

test("1.2: an interrupt that rejects, that fails with nothing in flight, or that wedges the provider fails", async () => {
  assert.deepEqual(await failedChecks({ ...createFakeProvider({ interruptible: true }), interrupt: async () => { throw new Error("nothing to stop"); } }), ["interrupt-stops-a-send"]);
  let calls = 0;
  assert.deepEqual(await failedChecks({ ...createFakeProvider({ interruptible: true }), interrupt: async () => { if ((calls += 1) > 1) throw new Error("idle"); } }), ["interrupt-stops-a-send"]);
  const real = createFakeProvider({ interruptible: true });
  let isWedged = false;
  const stuck = { ...real, interrupt: async () => { isWedged = true; }, send: (message: Parameters<typeof real.send>[0]) => (isWedged ? Promise.reject(new Error("wedged")) : real.send(message)) };
  const failedOnStuckInterrupt = await failedChecks(stuck);
  assert.ok(failedOnStuckInterrupt.includes("interrupt-stops-a-send"));
  assert.deepEqual(await failedChecks({ ...createFakeProvider({ interruptible: true }), interrupt: "stop" }), ["interrupt-stops-a-send"]);
});

test("1.2: duplex needs interrupt, identity needs a from, and spoken and duplex have shapes", async () => {
  assert.deepEqual(await failedChecks(createFakeProvider({ capabilities: { duplex: "half" } })), ["duplex-declares-interrupt"]);
  assert.deepEqual(await failedChecks(createFakeProvider({ capabilities: { duplex: "both" as "full" }, interruptible: true })), ["capabilities-shape"]);
  assert.deepEqual(await failedChecks(createFakeProvider({ capabilities: { spoken: "yes" as unknown as boolean } })), ["capabilities-shape"]);
  for (const identity of [{ from: "" }, {}, "room"]) {
    assert.deepEqual(await failedChecks({ ...createFakeProvider(), identity }), ["identity-shape"], JSON.stringify(identity));
  }
});

test("a poll that throws where it is called, or answers without a promise, still fails the poll check", async () => {
  assert.deepEqual(await failedChecks({ ...createFakeProvider(), poll: () => { throw new Error("boom"); } }), ["poll-returns-updates-and-honours-abort"]);
  assert.deepEqual(await failedChecks({ ...createFakeProvider(), poll: () => ({ updates: [] }) }), ["poll-returns-updates-and-honours-abort"]);
});
