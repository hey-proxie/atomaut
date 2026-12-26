/** A ticket as the pick reads it: its status, and the status type when the tracker gives one. */
export type TakenTicket = Readonly<{ status: string; statusType?: string }>;

/** What a ticket's taken state is read against: the states that hold a ticket, its claimant, and this instance's own name. */
export type TakenOptions = { takenStates: readonly string[]; claimant: string | undefined; self: string };
