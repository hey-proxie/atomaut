import type { Decision } from "../decisions/decision-provider.types.ts";

/** One line of the memory: the key of what the provider was shown, and the answer it gave. */
export type Remembered = { key: string; decision: Decision };

/** What `decideOnce` gives back: the provider's decision, and whether it was an earlier start's answer that was reused. */
export type DecideOnceResult = { decision: Decision; reused: boolean };
