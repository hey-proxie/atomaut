import type { ClaimFacts } from "../../claim-stall/stall-causes-and-claim-readings.ts";
import type { ListedPaneStatus } from "./index.types.ts";

/** The session, the subject and the time a verified close's order is written for. */
export interface VerifiedCloseFields {
  session: string;
  subject: string;
  now: number;
}

/** The inputs of `verifiedCloseOf`: the row and its labels, the holder's facts and comments, and the panes. */
export interface VerifiedCloseInput {
  row: number;
  labels: string[];
  session: string;
  facts: ClaimFacts;
  comments: any[];
  agents: ListedPaneStatus[] | null;
  now: number;
}
