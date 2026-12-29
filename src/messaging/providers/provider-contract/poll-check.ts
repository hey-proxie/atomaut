/** The check of a provider that holds a conversation: its poll stops when it is told to. */
import { present } from "../../../lib/present.ts";
import type { MessagingProvider } from "../provider-contract.types.ts";
import { expect } from "./check-steps.ts";
import type { PollOutcome, PollReply } from "./poll-check.types.ts";

const POLL_DEADLINE_MS = 1000;

/**
 * One call with a signal that is already aborted, since a real long poll would block this check for its whole timeout. Returning promptly once told to stop is the property the listener's shutdown depends on.
 * @param provider the provider whose poll is checked
 */
export async function checkPoll(provider: MessagingProvider) {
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
