import type { TrackerClaims } from "../work-gate/claim-stall-tick.ts";

/** The world a stall count is read from: the trackers' claims, the home board, and the agents. */
export type StallCountWorld = {
  trackers?: TrackerClaims[]; home?: { rows: object[]; comments: object[] | null }; agents?: { label: string; status: string; }[];
};
