/** An order the re-check tests read back: its session, cause, subject, prompt and cause key. */
export type RecheckOrder = { session: string; cause: string; subject: string; prompt: string; causeKey: string };
/** The clock and the re-check reading a tick is given, as the tests pass them. */
export type RecheckOptions = { nowMs?: number; recheck?: boolean };
/** A pull request fixture for the re-check switch tests, as `readPrs` would give it. */
export type RecheckPr = {
  number: number; files: { path: string }[]; changedFiles: number; labels: { name: string }[]; body: string; comments: unknown[]; headRefName: string;
  mergeStateStatus: string; statusCheckRollup: unknown[]; reviewDecision: string | null; isDraft: boolean };
/** The switch a decision is made with: whether the re-check is on. */
export type RecheckSwitch = { recheck: boolean };
