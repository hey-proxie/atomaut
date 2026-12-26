/** The options of one firing with the production allowance read: the state directory, and the seat's `agent get` answer. */
export type DefaultFiringOptions = { directory?: string; got?: string; };

/** A seat's allowance read: the reason it is spent for a label, or null when it is clear. */
export type SeatAllowance = (label: string) => string | null;

/** The options of a state directory: whether it holds a pause on this account. */
export type StateDirectoryOptions = { paused?: boolean; };
