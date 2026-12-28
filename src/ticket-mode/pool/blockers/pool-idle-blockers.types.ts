import type { PullState } from "../../../plugins/contracts/tracker-records.types.ts";

/** A pull request as a test gives it: its state, and its body text. */
export type PullBody = { state: PullState; body: string };
