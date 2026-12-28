/** The end-to-end test files whose programs keep ending on time (HEY-441), since how quickly one is ended is their subject, each with why. They run on the slow core only. */
export const ENDS_ON_TIME: Readonly<Record<string, string>> = {
  "src/packaging/slow-core/slow-core.e2e.test.ts": "its subject is a test run ended at a deadline or by an interrupt, and a run ended late starts more programs",
};
