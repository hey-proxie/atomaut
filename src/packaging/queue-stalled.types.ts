/** The failure a git call throws, as these tests read it: its exit status and what it printed. */
export type CommandFailure = { status?: number, stdout?: string };

/** A gate run carrying the link to its details page, when GitHub gave one. */
export type GateRunLink = { detailsUrl?: string };
