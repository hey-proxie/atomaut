/**
 * What a playing program is known by: the ticket it plays for, its pid and, for a player of a file, that file. A sound the voice helper plays (HEY-72) has `helper: true` and the pid of the process
 * that sent it: that pid is the sender's and not a player to kill, and an interrupt tells the helper to stop.
 */
export type Player = Readonly<{ ticket: string; pid: number; file?: string; helper?: true }>;

/** A send's ticket in the speech queue: its id, the pid of the process that sent it, and when it was made. */
export type Ticket = Readonly<{ id: string; pid: number; at: number }>;
