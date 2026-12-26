export type Role = "user" | "assistant";

/** A clock: the time now, in milliseconds since the epoch. */
export type ClockNow = () => number;

/** What a transcript line says: its text, and when it was said (now, when not given). */
export type SaidLine = { text: string; at?: number };
