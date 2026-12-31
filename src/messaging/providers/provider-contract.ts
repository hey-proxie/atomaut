/** The messaging provider contract: the intents a provider may tell, and the conformance run that is the only definition of a provider. */
import { ProviderConformanceError } from "./provider-conformance-error.ts";
import type { CheckAttempt, ConformanceFailure, ConformanceReport, ConformanceSkip, ConformanceTally, ConformanceTallyWithSkips, MessagingProvider } from "./provider-contract.types.ts";
import { expect } from "./provider-contract/check-steps.ts";
import { CONDITIONAL } from "./provider-contract/conditional-checks.ts";
import { ALWAYS } from "./provider-contract/unconditional-checks.ts";

/** The intents a provider can tell core (1.2): stop the output now, wake, and go to sleep. */
export const INTENT_KINDS = Object.freeze(["stop", "wake", "sleep"] as const);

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
  if (!shapeOk || !isProviderObject(provider)) throw new ProviderConformanceError({ failures, passed, skipped });
  await runUnconditionalChecks(provider, { failures, passed });
  await runConditionalChecks(provider, { failures, passed, skipped });
  if (failures.length > 0) throw new ProviderConformanceError({ failures, passed, skipped });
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
