/** A ticket a writer run filed: its key, its address, and whether the Pick view lists it. */
export type FiledTicket = { key: string; url: string | null; inPick: boolean };

/** Where a queued writer request was placed, and the form and mode it was queued with. */
export type PlacedRun = { placement: string; form: unknown; mode: string };

/** Whether the instance is stopping, so the sweeps that start new work stand down. */
export type IsStopping = () => boolean;

/** A function a timer runs on each tick. */
export type ScheduledRun = () => void;

/** The function that stops the change hints. */
export type StopHints = () => void;

/** A sweep that is run once and awaited. */
export type SweepRun = () => Promise<void>;
