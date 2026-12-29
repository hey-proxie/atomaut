/** Types of the tracker conformance checks: what a run of them is given. */

import type { TicketSource } from "../contracts/tracker.types.ts";
import type { TrackerWriting } from "../contracts/tracker-records.types.ts";

/**
 * What the caller has seeded: the key of a ticket the tracker holds, a key it holds none of, a second ticket the write checks may relate to the first, a closed ticket the archive check may archive (contract 1.11), and the key of a team the setup
 * checks may create a state, a label and an epic in (contract 1.14). A tracker cannot be asked offline what it holds, so the caller seeds the state the probe names. The suite writes only to what the probe names, and only through operations the implementation has.
 */
export type TrackerProbe = Readonly<{ known: string; missing: string; other?: string; closed?: string; team?: string }>;

export type Subject = Readonly<{ source: TicketSource; probe: TrackerProbe; writing?: TrackerWriting }>;
