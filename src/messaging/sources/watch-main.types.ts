/** A project folder and the home folder that goes with it. */
export type Checkout = { root: string; home: string; };

/** The lines a run writes to its output and its error. */
export type Sink = { out: string[]; err: string[]; };
