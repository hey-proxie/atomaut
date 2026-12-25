import type { Entry } from "../queue/queue-entries-and-outcomes.ts";

/** One running run as the queue holds it, with this pass's reads. */
export type RunWatch = { entry: Entry; name: string; dir: string; folder: string; resumed: ReadonlySet<string>; status: ReadonlyMap<string, string>; quick: boolean };

/** The listing's status by label, and whether a quick look took it (HEY-281). */
export type Listed = { status: ReadonlyMap<string, string>; quick: boolean };
