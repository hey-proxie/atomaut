/** `since` and `until` are epoch ms; `bootId` is the boot the hold was written in. */
export type RebootHold = Readonly<{ since: number; until: number; bootId: string }>;
export type RebootHoldRead = Readonly<{ kind: "none" }> | Readonly<{ kind: "held"; hold: RebootHold }> | Readonly<{ kind: "unreadable"; why: string }>;
/** What the reboot holds the board's starts with: `write` THROWS when the hold cannot be written. */
export type HoldStore = Readonly<{ write: (since: number, until: number) => void; clear: () => void }>;
/** The clock and the boot the hold reads its store from. */
export type HoldOptions = Readonly<{ stateDir: () => string | null; bootId: () => string | null }>;
/** What a hold is written as: its start, its end, and the boot it is written in (null when that cannot be read). */
export type HoldRecord = Readonly<{ since: number; until: number; bootId: string | null }>;
