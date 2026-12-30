/** An order that can be batched: its id, session, authored text, when it was queued, and whether it asks for an answer. */
export type BatchableHandoff = { id: string; session: string; prompt: string; queuedAt?: number; decision?: boolean; };

/** The options of {@link handoffBatches}: the clock, the byte budget of one delivery, and the labels of the engineer pool. */
export type HandoffBatchOptions = { now?: number; budget?: number; roster?: readonly string[]; };

/** One delivery built from a session's orders: the session, its cause key, its text and the ids it retires. */
export type HandoffBatch = { session: string; causeKey: string; prompt: string; ids: string[]; };

/** The byte budget and roster one session's batch is filled with. */
export type BatchBudget = { now: number; budget: number; roster: readonly string[]; };

/** An order taken into a batched delivery: its session, text, when it was queued, and its declarations. */
export type BatchedEntry = { session: string; prompt: string; queuedAt?: number; decision?: boolean; resume?: boolean; };

/** What a batched prompt is built from: the orders it carries, the ones that did not fit, the time, and the rendered body. */
export type BatchedPromptArguments = { take: readonly BatchedEntry[]; held: readonly unknown[]; now: number; body: string; };

/** Orders that declare whether they ask for an answer, which the decision header reads. */
export type DecisionDeclared = { decision?: boolean; };

/** A queued order given to {@link handoffOrder}: its id, session, text, when it was queued, and whether it re-sends a killed order. */
export type HandoffOrderInput = { id: string; session: string; prompt: string; queuedAt?: number; resume?: boolean; };

/** An order that names the session it is for. */
export type SessionKeyed = { session: string; };
