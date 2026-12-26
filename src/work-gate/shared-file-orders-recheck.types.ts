/** An order the re-check tests read back. */
export type RecheckOrder = { session: string, fallback?: string, cause: string, causeKey: string, prompt: string, subject: string, discriminator: string };
/** The re-check reading a test asks for. */
export type RecheckSwitch = { recheck: boolean };
/** A pull request fixture for the re-check tests, as `readPrs` would give it. */
export type RecheckPr = { number: number, files: { path: string }[], changedFiles: number, labels: { name: string }[], body: string, comments: unknown[],
  headRefName: string, reviewDecision: string | null, isDraft?: boolean, mergeStateStatus?: string, statusCheckRollup?: unknown[] };
/** The fields a test changes on a `RecheckPr` fixture, and the session its label names (a test with no label sets `labels: []`). */
export type RecheckPrOverrides = Partial<RecheckPr> & { session?: string };
/** The off and on orders of one dirty fixture. */
export type DirtyOrders = { off: RecheckOrder; on: RecheckOrder };
/** One named check of the dirty fixture. */
export type DirtyCheck = { name: string; check: (orders: DirtyOrders) => void };
