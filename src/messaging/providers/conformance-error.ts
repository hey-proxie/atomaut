import type { ConformanceFailure, ConformanceSkip, SuiteTally } from "./provider-contract.types.ts";

/** What every conformance suite throws: each failed check with its message, and what passed and was skipped. */
export abstract class ConformanceError extends Error {
  failures: ConformanceFailure[];
  passed: string[];
  skipped: ConformanceSkip[];
  /**
   * @param what what failed, as the message begins
   * @param tally how the checks went
   * @param tally.failures each failed check and its message
   * @param tally.passed the names of the checks that passed
   * @param tally.skipped the checks that did not apply, each with its reason
   */
  constructor(what: string, { failures, passed, skipped }: SuiteTally) {
    super(`${what}: ${failures.map((failure) => `${failure.check} (${failure.message})`).join("; ")}`);
    this.name = "ConformanceError";
    this.failures = failures;
    this.passed = passed;
    this.skipped = skipped;
  }
}
