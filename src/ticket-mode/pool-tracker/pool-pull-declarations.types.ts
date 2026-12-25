import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { PassReader } from "../pool-ticket-text/pool-ticket-text.types.ts";

/** The body of one merged pull request, with its address. */
export type MergedBody = { url: string; body: string };

/** The request to read the body of one merged pull request of a finished run: the run, the address, the reader of findings and the bodies read so far. */
export type BodyRequest = { entry: Entry; url: string; readFindings: PassReader; read: MergedBody[] };
