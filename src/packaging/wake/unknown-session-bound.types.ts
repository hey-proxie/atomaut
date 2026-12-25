/** One session as herdr lists it for the unknown-session bound: its label and its status. */
export type UnknownSeat = { label: string; status: string };

/** The inputs of one tick of the unknown-session bound: the queue file, the sessions herdr lists, the clock, and whether the account is paused. */
export type UnknownTickOptions = { queuePath: string; agents: UnknownSeat[]; now: number; paused?: boolean };
