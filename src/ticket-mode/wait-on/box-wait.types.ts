import type { FleetFreeWait, Reading } from "./index.types.ts";

/** One box of the fleet as a run's box wait sees it: who holds it, why it is not working, and whose trial it is on when that is not one of the run's own tickets. */
export type BoxRow = Readonly<{ box: string; heldBy: string | null; out: string | null; trial: string | null }>;

/** A box another run was given when it was woken, and that run's name. */
export type KeptBox = Readonly<{ box: string; who: string }>;

/** What a box wait comes to on a listing: `given` are the boxes the run gets when it is over, `why` says why it can never be. */
export type BoxAnswer = Readonly<{ status: "pending" | "finished" | "failed"; given: readonly string[]; why?: string }>;

/** A row of the listing's `boxes`, as `lease list --json` prints it. */
export type ListedBox = Readonly<{ box: string; out: string | null; trial: string | null }>;

/** A lease of the listing that names its boxes. */
export type BoxedLease = Readonly<{ holder: string; kind: string; label: string; boxes: readonly string[] }>;

/** How many boxes a wait asks for, or which. */
export type BoxCount = number | readonly string[];

/** A wait for boxes. */
export type BoxWait = FleetFreeWait & { boxes: BoxCount };

/** The keys of a run's tickets. */
export type OwnKeys = readonly string[];

/** A box wait's reading that could be judged. */
export type BoxReading = Extract<Reading, { rows: readonly BoxRow[] }>;
