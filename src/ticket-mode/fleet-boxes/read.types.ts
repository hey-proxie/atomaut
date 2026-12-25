/** The read of the fleet's status: it answers the text `fleet status --json` printed, or rejects when the client fails. */
export type FleetStatusRead = () => Promise<string>;

/** A failed call of the fleet client, which says whether it was killed for outliving its time limit. */
export type KilledFailure = NodeJS.ErrnoException & { killed?: boolean };
