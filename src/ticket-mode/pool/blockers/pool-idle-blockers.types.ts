import type { PullState } from "../../ticket-source/source.ts";

/** A pull request as a test gives it: its state, and its body text. */
export type PullBody = { state: PullState; body: string };
