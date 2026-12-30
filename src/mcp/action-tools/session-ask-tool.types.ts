import type { RunAtAnswer } from "../../ticket-mode/session-asks/session-answers.types.ts";

/** The one session ask the board lists for a run, which the answer is posted to. */
export type ListedAsk = Readonly<{ ask: string; run?: RunAtAnswer }>;
