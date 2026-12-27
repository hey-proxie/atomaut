import type { ConformanceFailure, ConformanceSkip } from "./provider-contract.types.ts";

/** What every conformance suite throws: each failed check with its message, and what passed and was skipped. */
export abstract class ConformanceError extends Error {
  failures: ConformanceFailure[];
  passed: string[];
  skipped: ConformanceSkip[];
  /**
   * @param failures each failed check and its message
   * @param passed the names of the checks that passed
   * @param skipped the checks that did not apply, each with its reason
   */
  constructor(failures: ConformanceFailure[], passed: string[], skipped: ConformanceSkip[]) {
    super(`provider failed conformance: ${failures.map((failure) => `${failure.check} (${failure.message})`).join("; ")}`);
    this.name = "ConformanceError";
    this.failures = failures;
    this.passed = passed;
    this.skipped = skipped;
  }
}
