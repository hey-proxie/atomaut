/** What `gh` answers a call: what it prints, or the line it prints on stderr as it exits 1. */
export type GhReply = { out: string } | { fail: string };
/** The calls `gh` answers, first match wins: a pattern over the arguments joined by spaces, `*` standing for any text. A call no pattern matches prints nothing and exits 0. */
export type GhCases = readonly (readonly [pattern: string, reply: GhReply])[];

/** What a sweep said, how it ended, and the writes it made. */
export type Swept = { said: string; status: number | null; merged: boolean; commented: string[] };
