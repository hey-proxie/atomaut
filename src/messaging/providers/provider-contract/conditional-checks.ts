/** The checks that apply only to what a provider declares, each with the reason it is skipped. */
import { present } from "../../../lib/present.ts";
import { AUDIENCE, MAX_DESTINATIONS } from "./audience.ts";
import { CONTRACT_TEXT, expect, isRejected, sendOk } from "./check-steps.ts";
import type { ConditionalCheck } from "./conditional-checks.types.ts";
import { checkPoll } from "./poll-check.ts";
import { checkInterrupt, checkSpokenForm } from "./voice-checks.ts";

export const CONDITIONAL: Record<string, ConditionalCheck> = {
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
