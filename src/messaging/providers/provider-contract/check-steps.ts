/** The steps every conformance check is written in: a probe send, a refusal, a bounded wait and the assertion. */
import { TimeLimitError, withinTime } from "../../../install/time-limit.ts";
import type { MessagingProvider } from "../provider-contract.types.ts";
import type { CheckAction, ConformanceCondition, Settlement } from "./check-steps.types.ts";

export const CONTRACT_TEXT = "conformance probe";

/** How `action` ends, waiting no longer than `deadlineMs`. It is started at once. */
export async function settlement(action: CheckAction, deadlineMs: number): Promise<Settlement> {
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
export async function isRejected(action: CheckAction): Promise<boolean> {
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
export async function sendOk(provider: MessagingProvider, message: Parameters<MessagingProvider["send"]>[0]): Promise<Awaited<ReturnType<MessagingProvider["send"]>>> {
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
export function expect({ condition }: ConformanceCondition, message: string) {
  if (!condition) throw new Error(message);
}
