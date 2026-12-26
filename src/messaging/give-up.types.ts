/** A message given up after its failed sends or its long wait: how often it was tried and the last failure. */
export type GiveUpPlan = { action: "give-up"; tries: number; error: string | null };

/** What `planAbandonment` answers: a give-up, or that the message was already given up. */
export type Abandonment = GiveUpPlan | { action: "none"; why: "abandoned" };

/** The one effect a give-up needs: writing a line to the delivery ledger. */
export type GiveUpEffects = { record: (fields: Record<string, unknown>) => unknown };

/** What a give-up returns to the caller: the key and the decision text it prints. */
export type GiveUpDecision = { key: string; action: string };
