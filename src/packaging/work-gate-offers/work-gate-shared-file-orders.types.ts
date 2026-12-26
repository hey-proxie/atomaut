/** An order the shared-file check hands to a session, as these tests read it. */
export type Order = { session: string, fallback?: string, cause: string, causeKey: string, prompt: string, subject: string };
/** A pull request as the shared-file check reads it. */
export type Pr = { number: number, files: { path: string }[], changedFiles: number, labels: { name: string }[], body: string, comments: unknown[], repoKey?: string, repo?: string,
  headRefName: string };
/** The fields a test changes on a pull request, with the session its label names (a test with no label passes `labels`). */
export type PrOverrides = Partial<Pr> & { session?: string };
/** Where the check writes a line it says about a pull request it left out. */
export type SayLine = (line: string) => void;
/** The cause and prompt of an order, which is what an assertion reads. */
export type OrderText = { cause: string; prompt: string };
/** A pull request's order beside the orders of the pull requests it is read with. */
export type NoSessionOrders = { order: Order; owned: Order };
/** A check on the order of a pull request that has no session. */
export type NoSessionCheck = { name: string; check: (orders: NoSessionOrders) => void };
/** An order beside the orders it overlaps. */
export type OverlapOrders = { order: Order; rest: Order[] };
/** A check on the order of a dependency bot's pull request, or of one whose owner ended. */
export type OverlapCheck = { name: string; check: (orders: OverlapOrders) => void };
