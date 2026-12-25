import type { ClaimFacts, Reading } from "../claim-stall/stall-causes-and-claim-readings.ts";

/** One order a restart-notice tick gives: the cause, its key, the prompt, and the release it carries, if any. */
export type Order = { cause: string; causeKey: string; prompt: string; release?: unknown };
/** The options of a restart-notice test's reading: its facts' overrides and its reading. */
export type SeenOptions = { over?: Partial<ClaimFacts>; reading?: Reading };
/** The options of one restart-notice tick: the holder's session id, the wake ledger, herdr's status, and whether the claim is a nothing-claim. */
export type TickOptions = { id: string | null; wakeLedger?: string; status?: string; nothing?: boolean };
/** The body a test runs inside a fresh state directory. */
export type DirectoryBody<T> = (directory: string) => T;
