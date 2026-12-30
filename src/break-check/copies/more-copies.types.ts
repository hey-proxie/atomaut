/** The shapes of the decisions of `more-copies.ts`. */

/** What a look found, for how many copies may run: the copies `running`, the cores they ask for together, the cores `held`, the most memory one was seen to hold, and the memory booked for each core. */
export type Seen = Readonly<{ running: number; demand: number; held: number; mostBytes: number; bookedBytesPerCore: number }>;

/** What the copies need of the lease: the cores that the demand and the memory they hold together take. */
export type Needed = Readonly<{ demand: number; bytes: number; bookedBytesPerCore: number }>;
