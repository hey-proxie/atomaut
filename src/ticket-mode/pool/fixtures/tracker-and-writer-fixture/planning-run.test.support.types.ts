/** The shape of a plan the tracker took. */


/** A plan the tracker attached: the ticket it is attached to, its files, and the state it was moved to. */
export type AttachedPlan = { key: string; files: string[]; state: string | null };
