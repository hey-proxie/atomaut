/**
 * A failed unit, as a board finds it and as it travels to another board. `port` is there when something holds the unit's port; then `holder` and `pid` say a service of this user (both), this user's process
 * outside any service (`pid`), a service no command of this user ends (`holder`), or a process that cannot be seen (neither). `timer` says a timer runs the unit.
 */
export type DownUnit = Readonly<{ unit: string; since: number | null; timer?: true; port?: number; holder?: string; pid?: number }>;

/** The newest line the unit's own process wrote, or why there is none to quote. */
export type LastLine = Readonly<{ text: string }> | "secret" | "none" | "unread";

/** What an item is made of: the host, the unit, its last line, and, for a host that has been silent, when it last said so. */
export type Found = Readonly<{ host: string; down: DownUnit; last: LastLine; saidAt?: number }>;

/** The command that hands a unit's port over, and what it ends. */
export type HandOver = Readonly<{ ends: string; command: string }>;
