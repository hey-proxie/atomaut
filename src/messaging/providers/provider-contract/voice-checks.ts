/** The checks of a provider that speaks: the spoken form is enforced, and a send can be interrupted. */
import { spokenForm } from "../../answers/spoken.ts";
import type { MessagingProvider } from "../provider-contract.types.ts";
import { CONTRACT_TEXT, expect, isRejected, sendOk, settlement } from "./check-steps.ts";

export const INTERRUPT_DEADLINE_MS = 1000;

/** A spoken send takes as long as saying it does, so the one after an interrupt is given longer: it only has to prove the provider is not wedged. */
const AFTER_INTERRUPT_DEADLINE_MS = 5000;

/** One text for each thing a spoken provider refuses. */
const WRITTEN_PROBES = Object.freeze(["see https://example.com", "ok\n\nas of 14:05Z"]);

/** Both directions for each probe of `provider`: the written text is refused, and what core would send in its place is taken. */
export async function checkSpokenForm(provider: MessagingProvider) {
  await sendOk(provider, { text: CONTRACT_TEXT });
  for (const written of WRITTEN_PROBES) {
    expect({ condition: await isRejected(() => provider.send({ text: written })) }, `a spoken provider accepted ${JSON.stringify(written)}, which cannot be spoken`);
    await sendOk(provider, { text: spokenForm(written) });
  }
}

/** A send of `maxText` characters is the longest one `provider` can be in the middle of, so that is the one interrupted. */
export async function checkInterrupt(provider: MessagingProvider) {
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
