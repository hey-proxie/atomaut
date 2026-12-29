// @ts-check
import { TimeLimitError, withinTime } from "../../install/time-limit.ts";
import { present } from "../../lib/present.ts";
import { spokenForm } from "../answers/spoken.ts";
import { ProviderConformanceError } from "./provider-conformance-error.ts";
import type { CheckAction, CheckAttempt, ConditionalCheck, ConformanceCondition, ConformanceFailure, ConformanceReport, ConformanceSkip, ConformanceTally, ConformanceTallyWithSkips, MessagingProvider, PollOutcome, PollReply, ProviderCheck, Settlement } from "./provider-contract.types.ts";
export { ConformanceError } from "./conformance-error.ts";
export type { ListenOptions } from "./provider-contract.types.ts";

/** The intents a provider can tell core (1.2): stop the output now, wake, and go to sleep. */
export const INTENT_KINDS = Object.freeze(["stop", "wake", "sleep"] as const);

const CONTRACT_TEXT = "conformance probe";
const POLL_DEADLINE_MS = 1000;
export const INTERRUPT_DEADLINE_MS = 1000;
/** A spoken send takes as long as saying it does, so the one after an interrupt is given longer: it only has to prove the provider is not wedged. */
const AFTER_INTERRUPT_DEADLINE_MS = 5000;
const DUPLEX_MODES: readonly unknown[] = Object.freeze(["half", "full"]);
/** One text for each thing a spoken provider refuses. */
const WRITTEN_PROBES = Object.freeze(["see https://example.com", "ok\n\nas of 14:05Z"]);
const BOOLEAN_CAPABILITIES = Object.freeze(["silent", "buttons", "replies", "conversation"]);
/** Declared only by a provider that can do them: absent is false, so these are checked WHEN present and asked for only when `true`. */
const OPTIONAL_BOOLEAN_CAPABILITIES = Object.freeze(["edit", "pin", "spoken"]);

/**
 * Who a message is for. `ask` needs the chairman; `announcement` is told to him and asks nothing. The only two there are.
 * A provider refuses `actions` on an announcement always, because nothing there may require a reply. An absent `audience` means `ask`, where every send went before the field existed, and it is the core that refuses a kind with no declared audience.
 */
export const AUDIENCE = Object.freeze({ ask: "ask", announcement: "announcement" });
/** Typed as strings on purpose: it is what an UNTRUSTED `audience` is checked against, so `includes` must accept one. */
export const AUDIENCES: readonly string[] = Object.freeze(Object.values(AUDIENCE));
/** How many distinct destinations a provider may route the audiences to: one per audience at most. */
const MAX_DESTINATIONS = AUDIENCES.length;

/** Both directions for each probe of `provider`: the written text is refused, and what core would send in its place is taken. */
async function checkSpokenForm(provider: MessagingProvider) {
  await sendOk(provider, { text: CONTRACT_TEXT });
  for (const written of WRITTEN_PROBES) {
    expect({ condition: await isRejected(() => provider.send({ text: written })) }, `a spoken provider accepted ${JSON.stringify(written)}, which cannot be spoken`);
    await sendOk(provider, { text: spokenForm(written) });
  }
}

/** A send of `maxText` characters is the longest one `provider` can be in the middle of, so that is the one interrupted. */
async function checkInterrupt(provider: MessagingProvider) {
  expect({ condition: typeof provider.interrupt === "function" }, "interrupt is declared and is not a function");
  const cut = settlement(() => provider.send({ text: "x".repeat(provider.capabilities.maxText) }), INTERRUPT_DEADLINE_MS);
  await new Promise((resolve) => setTimeout(resolve, 0));
  const stopped = await settlement(async () => provider.interrupt?.(), INTERRUPT_DEADLINE_MS);
  expect({ condition: stopped === "resolved" }, `interrupt() with a send in flight ${stopped}, and must resolve within ${INTERRUPT_DEADLINE_MS} ms`);
  expect({ condition: await cut !== "timed-out" }, `a send of maxText characters had not settled ${INTERRUPT_DEADLINE_MS} ms after it was interrupted`);
  const again = await settlement(async () => provider.interrupt?.(), INTERRUPT_DEADLINE_MS);
  expect({ condition: again === "resolved" }, `a second interrupt() with nothing in flight ${again}`);
  const next = await settlement(() => sendOk(provider, { text: CONTRACT_TEXT }), AFTER_INTERRUPT_DEADLINE_MS);
  expect({ condition: next === "resolved" }, `a send after an interrupt ${next}`);
}

/** How `action` ends, waiting no longer than `deadlineMs`. It is started at once. */
async function settlement(action: CheckAction, deadlineMs: number): Promise<Settlement> {
  try {
    await withinTime(deadlineMs, "a provider call", (async () => action())());
    return "resolved";
  } catch (error: unknown) {
    return error instanceof TimeLimitError ? "timed-out" : "rejected";
  }
}

/**
 * Whether `action` rejects.
 * @param action the call that may reject
 */
async function isRejected(action: CheckAction): Promise<boolean> {
  try {
    await action();
    return false;
  } catch {
    return true;
  }
}

/**
 * Sends `message` through `provider` and checks that what came back has a messageRef.
 * @param provider the provider to send through
 * @param message the message to send
 */
async function sendOk(provider: MessagingProvider, message: Parameters<MessagingProvider["send"]>[0]): Promise<Awaited<ReturnType<MessagingProvider["send"]>>> {
  const result = await provider.send(message);
  expect({ condition: result !== null && typeof result === "object" }, "send returned no result object");
  expect({ condition: typeof result.messageRef === "string" && result.messageRef !== "" }, "send returned no messageRef");
  return result;
}

/**
 * @param check the check's outcome
 * @param check.condition whether the check holds
 * @param message what is said when it does not hold
 */
function expect({ condition }: ConformanceCondition, message: string) {
  if (!condition) throw new Error(message);
}

const ALWAYS: Record<string, ProviderCheck> = {
  identity(provider) {
    expect({ condition: typeof provider.id === "string" && provider.id !== "" }, "id must be a non-empty string");
  },
  "capabilities-shape"(provider) {
    const caps = provider.capabilities;
    expect({ condition: caps !== null && typeof caps === "object" }, "capabilities must be an object");
    expectBooleanFlags(caps);
    expect({ condition: Number.isSafeInteger(caps.maxText) && caps.maxText > 0 }, "capabilities.maxText must be a positive integer");
    expect({ condition: caps.ratePerSecond === undefined || (Number.isFinite(caps.ratePerSecond) && caps.ratePerSecond > 0) },
      "capabilities.ratePerSecond, when declared, must be a positive number");
    expect({ condition: caps.destinations === undefined || (Number.isSafeInteger(caps.destinations) && caps.destinations >= 1 && caps.destinations <= MAX_DESTINATIONS) },
      `capabilities.destinations, when declared, must be an integer from 1 to ${MAX_DESTINATIONS}`);
    expect({ condition: caps.duplex === undefined || DUPLEX_MODES.includes(caps.duplex) }, 'capabilities.duplex, when declared, must be "half" or "full"');
  },
  async "send-returns-message-ref"(provider) {
    await sendOk(provider, { text: CONTRACT_TEXT });
  },
  async "message-refs-are-distinct"(provider) {
    const first = await sendOk(provider, { text: `${CONTRACT_TEXT} 1` });
    const second = await sendOk(provider, { text: `${CONTRACT_TEXT} 2` });
    expect({ condition: first.messageRef !== second.messageRef }, "two sends returned the same messageRef");
  },
  async "silent-is-honoured"(provider) {
    const requested = await sendOk(provider, { text: CONTRACT_TEXT, silent: true });
    expect({ condition: requested.silent === provider.capabilities.silent },
      `silent was requested and the provider reports applying silent=${requested.silent} while declaring capabilities.silent=${provider.capabilities.silent}`);
    const ordinary = await sendOk(provider, { text: CONTRACT_TEXT, silent: false });
    expect({ condition: ordinary.silent === false }, "an ordinary send was reported as silent");
  },
  async "audience-is-honoured"(provider) {
    for (const audience of AUDIENCES) {
      const result = await sendOk(provider, { text: CONTRACT_TEXT, audience });
      expect({ condition: result.audience === audience }, `audience ${audience} was requested and the provider reports applying audience=${JSON.stringify(result.audience)}`);
    }
    const unspecified = await sendOk(provider, { text: CONTRACT_TEXT });
    expect({ condition: unspecified.audience === AUDIENCE.ask }, `a send with no audience must land where every send did (ask), not ${JSON.stringify(unspecified.audience)}`);
  },
  async "unknown-audience-is-refused"(provider) {
    expect({ condition: await isRejected(() => provider.send({ text: CONTRACT_TEXT, audience: "everyone" })) }, "an audience that is neither ask nor announcement was accepted");
  },
  async "max-text-is-accepted-at-the-limit"(provider) {
    await sendOk(provider, { text: "x".repeat(provider.capabilities.maxText) });
  },
  async "max-text-is-enforced"(provider) {
    const overlong = "x".repeat(provider.capabilities.maxText + 1);
    expect({ condition: await isRejected(() => provider.send({ text: overlong })) }, `a text of maxText+1 (${overlong.length}) characters was accepted`);
  },
  async "empty-text-is-refused"(provider) {
    expect({ condition: await isRejected(() => provider.send({ text: "" })) }, "an empty text was accepted");
  },
};

function expectBooleanFlags(caps: Record<string, unknown>) {
  for (const name of BOOLEAN_CAPABILITIES) expect({ condition: typeof caps[name] === "boolean" }, `capabilities.${name} must be a boolean`);
  for (const name of OPTIONAL_BOOLEAN_CAPABILITIES) {
    expect({ condition: caps[name] === undefined || typeof caps[name] === "boolean" }, `capabilities.${name}, when declared, must be a boolean`);
  }
}

const CONDITIONAL: Record<string, ConditionalCheck> = {
  "reply-to-is-accepted": {
    applies: (provider) => provider.capabilities.replies === true,
    reason: "capabilities.replies is not declared",
    async run(provider) {
      const original = await sendOk(provider, { text: CONTRACT_TEXT });
      await sendOk(provider, { text: `${CONTRACT_TEXT} reply`, replyTo: original.messageRef });
    },
  },
  "actions-are-accepted": {
    applies: (provider) => provider.capabilities.buttons === true,
    reason: "capabilities.buttons is not declared",
    async run(provider) {
      await sendOk(provider, { text: CONTRACT_TEXT, actions: [{ label: "Yes", data: "yes" }] });
    },
  },
  "announcement-refuses-actions": {
    applies: (provider) => provider.capabilities.buttons === true,
    reason: "capabilities.buttons is not declared, so no provider-drawn action can be asked of an announcement",
    async run(provider) {
      await sendOk(provider, { text: CONTRACT_TEXT, audience: AUDIENCE.announcement });
      const refused = await isRejected(() => provider.send({ text: CONTRACT_TEXT, audience: AUDIENCE.announcement, actions: [{ label: "Yes", data: "yes" }] }));
      expect({ condition: refused }, "an announcement carrying actions was accepted: the channel is one-way, so a button under it asks for an answer nobody reads");
    },
  },
  "announcement-reply-to-follows-its-destination": {
    applies: (provider) => provider.capabilities.replies === true,
    reason: "capabilities.replies is not declared, so a reply cannot be asked of an announcement",
    async run(provider) {
      const original = await sendOk(provider, { text: CONTRACT_TEXT });
      const reply = { text: CONTRACT_TEXT, audience: AUDIENCE.announcement, replyTo: original.messageRef };
      if ((provider.capabilities.destinations ?? 1) >= MAX_DESTINATIONS) {
        expect({ condition: await isRejected(() => provider.send(reply)) }, "an announcement carrying replyTo into its own channel was accepted: the channel is one-way");
      } else {
        await sendOk(provider, reply);
      }
    },
  },
  "edit-changes-a-sent-message": {
    applies: (provider) => provider.capabilities.edit === true,
    reason: "capabilities.edit is not declared",
    async run(provider) {
      expect({ condition: typeof provider.edit === "function" }, "capabilities.edit is declared and edit is not a function");
      const original = await sendOk(provider, { text: CONTRACT_TEXT });
      const changed = await provider.edit?.({ messageRef: original.messageRef, text: `${CONTRACT_TEXT} edited` });
      expect({ condition: changed?.messageRef === original.messageRef }, `edit reported messageRef ${JSON.stringify(changed?.messageRef)} for ${original.messageRef}`);
      expect({ condition: changed?.unchanged === false }, `an edit that changed the text reported unchanged=${JSON.stringify(changed?.unchanged)}`);
    },
  },
  "edit-refuses-empty-and-overlong-text": {
    applies: (provider) => provider.capabilities.edit === true,
    reason: "capabilities.edit is not declared",
    async run(provider) {
      const original = await sendOk(provider, { text: CONTRACT_TEXT });
      expect({ condition: await isRejected(async () => present(provider.edit, "an edit function").call(provider, { messageRef: original.messageRef, text: "" })) }, "an edit to empty text was accepted");
      const overlong = "x".repeat(provider.capabilities.maxText + 1);
      expect({ condition: await isRejected(async () => present(provider.edit, "an edit function").call(provider, { messageRef: original.messageRef, text: overlong })) }, `an edit to a text of maxText+1 (${overlong.length}) characters was accepted`);
    },
  },
  "pin-is-accepted": {
    applies: (provider) => provider.capabilities.pin === true,
    reason: "capabilities.pin is not declared",
    async run(provider) {
      expect({ condition: typeof provider.pin === "function" }, "capabilities.pin is declared and pin is not a function");
      const original = await sendOk(provider, { text: CONTRACT_TEXT });
      const pinned = await provider.pin?.({ messageRef: original.messageRef });
      expect({ condition: pinned?.messageRef === original.messageRef }, `pin reported messageRef ${JSON.stringify(pinned?.messageRef)} for ${original.messageRef}`);
    },
  },
  "poll-returns-updates-and-honours-abort": {
    applies: (provider) => provider.capabilities.conversation === true,
    reason: "capabilities.conversation is not declared",
    run: checkPoll,
  },
  "spoken-form-is-enforced": {
    applies: (provider) => provider.capabilities.spoken === true,
    reason: "capabilities.spoken is not declared",
    run: checkSpokenForm,
  },
  "interrupt-stops-a-send": {
    applies: (provider) => provider.interrupt !== undefined,
    reason: "interrupt is not declared",
    run: checkInterrupt,
  },
  "duplex-declares-interrupt": {
    applies: (provider) => provider.capabilities.duplex !== undefined,
    reason: "capabilities.duplex is not declared",
    run: async (provider) => expect({ condition: typeof provider.interrupt === "function" }, "capabilities.duplex is declared and interrupt is not a function: a provider that talks must be stoppable"),
  },
  "identity-shape": {
    applies: (provider) => provider.identity !== undefined,
    reason: "identity is not declared",
    run: async (provider) => expect({ condition: typeof provider.identity?.from === "string" && provider.identity.from !== "" }, "identity.from must be a non-empty string"),
  },
};

/**
 * One call with a signal that is already aborted, since a real long poll would block this check for its whole timeout. Returning promptly once told to stop is the property the listener's shutdown depends on.
 * @param provider the provider whose poll is checked
 */
async function checkPoll(provider: MessagingProvider) {
  expect({ condition: typeof provider.poll === "function" }, "capabilities.conversation is declared and poll is not a function");
  const polling = present(provider.poll, "a poll function").call(provider, undefined, AbortSignal.abort());
  expect({ condition: polling instanceof Promise }, "poll must answer a promise");
  let timer;
  const deadline = new Promise<PollOutcome>((resolve) => { timer = setTimeout(() => resolve({ timedOut: true }), POLL_DEADLINE_MS); });
  const outcome = await Promise.race([pollOutcome(polling), deadline]);
  clearTimeout(timer);
  expect({ condition: !outcome.timedOut }, `poll with an already-aborted signal did not settle within ${POLL_DEADLINE_MS} ms`);
  if ("value" in outcome) expect({ condition: Array.isArray(outcome.value?.updates) }, "poll must resolve { updates: [...], cursor }");
}

/**
 * The reply of a poll, or that it was rejected. The poll is started by the caller, so one that throws instead of rejecting still fails the check.
 * @param polling the poll under way
 */
async function pollOutcome(polling: Promise<PollReply>): Promise<PollOutcome> {
  try {
    return { value: await polling };
  } catch {
    return { rejected: true };
  }
}

/**
 * Whether there is a provider to check at all: everything else about it is what the checks are for.
 * @param provider what was handed to the conformance run
 */
const isProviderObject = (provider: unknown): provider is MessagingProvider =>
  typeof provider === "object" && provider !== null && "send" in provider && typeof provider.send === "function";

/**
 * Runs every check, so one run reports EVERY way a provider is wrong rather than the first. Every provider's own test calls it, so a provider that fails it cannot be wired in. A check that does not apply is listed in `skipped` with its reason, never passed.
 * @param provider the provider under test
 *
 * @returns resolves only when nothing failed
 * @throws {ProviderConformanceError} listing each failed check
 */
export async function runProviderConformance(provider: unknown): Promise<ConformanceReport> {
  const failures: ConformanceFailure[] = [];
  const passed: string[] = [];
  const skipped: ConformanceSkip[] = [];
  const shapeOk = await didPass("provider-object", () => expect({ condition: isProviderObject(provider) }, "a provider is an object with a send function"), failures);
  if (!shapeOk || !isProviderObject(provider)) throw new ProviderConformanceError(failures, passed, skipped);
  await runUnconditionalChecks(provider, { failures, passed });
  await runConditionalChecks(provider, { failures, passed, skipped });
  if (failures.length > 0) throw new ProviderConformanceError(failures, passed, skipped);
  return { passed, skipped };
}

async function runUnconditionalChecks(provider: MessagingProvider, { failures, passed }: ConformanceTally) {
  for (const [check, run] of Object.entries(ALWAYS)) {
    if (await didPass(check, () => run(provider), failures)) passed.push(check);
  }
}

async function runConditionalChecks(provider: MessagingProvider, { failures, passed, skipped }: ConformanceTallyWithSkips) {
  for (const [check, { applies, reason, run }] of Object.entries(CONDITIONAL)) {
    if (!(await didPass(`${check}:applicability`, () => applies(provider), failures))) continue;
    if (!applies(provider)) skipped.push({ check, reason });
    else if (await didPass(check, () => run(provider), failures)) passed.push(check);
  }
}

/**
 * Runs one check and records its failure; true when it passed.
 * @param check the check's name
 * @param run the check, which throws when it fails
 * @param failures the list a failure is pushed onto
 */
async function didPass(check: string, run: CheckAttempt, failures: ConformanceFailure[]): Promise<boolean> {
  try {
    await run();
    return true;
  } catch (error) {
    failures.push({ check, message: Error.isError(error) ? error.message : String(error) });
    return false;
  }
}
