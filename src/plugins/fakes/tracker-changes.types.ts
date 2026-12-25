/** A ticket as the fake last saw it: its state and ticket as text, and the time it was first seen that way. */
export type SeenTicket = { as: string; at: number };

/** Each ticket as it was last seen, and when. */
export type SeenTickets = Map<string, SeenTicket>;
