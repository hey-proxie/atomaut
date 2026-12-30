/** The shapes of the state trackers. */


/** A call the fake tracker recorded: the operation, and the arguments it was given. */
export type TrackerCall = { op: string; args: unknown[] };

/** The controls of the done tracker: what `complete` and `updateTicketText` do when a test changes them. */
export type DoneControl = { hold: Promise<void> | null; refuse: string | null; note: string | null; refuseUpdate: boolean; title: string };

/** The text of a ticket an update changes: its title, when it is changed. */
export type TicketTextUpdate = { title?: string };

/** The controls of the state tracker: the message a restore is refused with, and the promise a restore waits on. */
export type RestoreControl = { refuseRestore: string | null; hold: Promise<void> | null };
export type StateMove = { from: string; to: string };
