/** The checks every provider must pass, whatever it declares. */
import { AUDIENCE, AUDIENCES, MAX_DESTINATIONS } from "./audience.ts";
import { CONTRACT_TEXT, expect, isRejected, sendOk } from "./check-steps.ts";
import type { ProviderCheck } from "./unconditional-checks.types.ts";

const DUPLEX_MODES: readonly unknown[] = Object.freeze(["half", "full"]);
const BOOLEAN_CAPABILITIES = Object.freeze(["silent", "buttons", "replies", "conversation"]);

/** Declared only by a provider that can do them: absent is false, so these are checked WHEN present and asked for only when `true`. */
const OPTIONAL_BOOLEAN_CAPABILITIES = Object.freeze(["edit", "pin", "spoken"]);

export const ALWAYS: Record<string, ProviderCheck> = {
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
