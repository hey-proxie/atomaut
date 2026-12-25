/**
 * A queued short run: its kind, what it is called (the name the host read gives its wait, but for a deciding round, whose wait is under its ticket's key), its run id (a ticket's key for a deciding round), the ticket it is for when it has one,
 * when it was queued, who asked (`person`, an agent's name, or `board`), what holds it (null when nothing does) and whether it is due.
 */
export type ShortRunTurn = Readonly<{ kind: "writer" | "check" | "publish" | "decide"; name: string; id: string; key?: string; queuedAt: number; by: string; hold: string | null; due: boolean }>;

/** A short run before its place is worked out: {@link ShortRunTurn} without whether it is due. */
export type Waiting = Omit<ShortRunTurn, "due">;
