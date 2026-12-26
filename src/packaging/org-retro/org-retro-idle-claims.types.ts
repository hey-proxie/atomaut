/** A claimed row of the code host, the holder of one claim: its tracker, row number, session and the time it was claimed. */
export type ClaimedHolder = { tracker: number; row: number; session: string; claimedAt: number };

/** The inputs of one idle-claim reading: the claimed rows, the open pull requests, the declarations and the wake ledger. */
export type IdleReadingInput = {
  holders: ClaimedHolder[];
  prs?: { session: string }[];
  declare?: Record<string, number>;
  ledger?: string;
};

/** The claimed rows and open pull requests that the fake code host is made to hold. */
export type IdleCodeHostFacts = { holders: ClaimedHolder[]; prs: { session: string }[] };
