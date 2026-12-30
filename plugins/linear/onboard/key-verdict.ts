/** What Linear says of a key: whose it is, refused, or out of reach. */

import type { OnboardStepDependencies } from "../../../src/plugins/manifest/module.types.ts";
import { linearSource } from "../linear.ts";
import type { StatusError, Verdict } from "../onboard.types.ts";
import { firstLine, scrub } from "./secret-output.ts";

/** How long Linear has to answer the check: a connection that hangs is Linear being out of reach, which the step says, and not a step that never ends. */
const CHECK_TIMEOUT_MS = 15_000;

/** Linear's answers that mean the key is not good: a refusal to authenticate, as opposed to Linear being down or out of reach. */
const REFUSED = new Set([400, 401, 403]);

/**
 * Asks Linear whose key `key` is. Never throws, and never carries the key in what it says. The key is checked at once, so the step can say whose account it is.
 * @param key the key to ask Linear about
 * @param dependencies the step's dependencies, including the fetch to Linear
 */
export async function verdictOn(key: string, dependencies: OnboardStepDependencies): Promise<Verdict> {
  try {
    const me = await linearSource({ key, fetch: timedFetch(dependencies) }).me?.();
    return { kind: "accepted", name: me?.name ?? "this key's owner" };
  } catch (error) {
    return failedVerdict(error, key);
  }
}

/**
 * The fetch of `dependencies`, with each request cut off at the check's time limit.
 * @param dependencies the step's dependencies, including the fetch to Linear
 */
function timedFetch(dependencies: OnboardStepDependencies): typeof fetch {
  return (input, init) => dependencies.fetch(input, { ...init, signal: AbortSignal.timeout(CHECK_TIMEOUT_MS) });
}

/**
 * What an `error` of the check says of the `key`: refused, or Linear out of reach, with the key scrubbed from the reason.
 * @param error what the check threw
 * @param key the key to scrub from the reason
 */
function failedVerdict(error: unknown, key: string): Verdict {
  const status = (error as StatusError).status;
  const message = Error.isError(error) ? error.message : String(error);
  const reason = scrub(firstLine(message, null), key);
  const isRefused = typeof status === "number" && REFUSED.has(status);
  return { kind: isRefused ? "rejected" : "unreachable", reason };
}
