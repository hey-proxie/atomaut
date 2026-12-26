/** A queued order the seat is given before the one under test. */
export type HeldOrder = { fyi?: boolean; };
/** The options of one live-seat order: whether the seat is live, how herdr refuses it, the orders held first, and the herdr session. */
export type LiveOrderOptions = { live?: boolean; refusing?: string; held?: HeldOrder[]; session?: string; };
