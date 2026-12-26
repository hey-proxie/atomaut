import type { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import type { createFakeReviewer } from "../../plugins/fakes/reviewer.ts";

/** A checkout refused at `head` since `since` (ms), in the words of the last refusal. */
export type Refused = Readonly<{ head: string; since: number; refusal: string }>;

/** What the source keeps of one board: its refused checkouts by pull request, and the list it last wrote (undefined until it has). */
export type Tracked = Readonly<{ refused: ReadonlyMap<string, Refused>; written: string | undefined }>;

/** When a refused checkout is signalled: the clock, and the ticket whose run holds the pull request, or null for none. */
export type SignalAt = Readonly<{ now: number; key: string | null }>;

/** What a refused checkout's words mean: what failed, and where to look to see why. */
export type RefusalFailure = Readonly<{ what: string; look: string }>;

/** The context a checkout test starts from: a reviewer and a code host, when the test gives them. */
export type ContextOverrides = Readonly<{ reviewer?: ReturnType<typeof createFakeReviewer>; codeHost?: ReturnType<typeof createFakeCodeHost> }>;

/** One try of a review checkout: what it made, or why it could not. */
export type CheckOut<Checkout> = () => Promise<Checkout>;
