import type { TicketSource } from "../../contracts/tracker.types.ts";
import type { TrackerSetup } from "../../contracts/tracker/setup.types.ts";

/** The setup check's body: it runs against a team the probe names, with the tracker's setup and source. */
export type SetupCheckRun = (setup: TrackerSetup, team: string, source: TicketSource) => Promise<void>;
