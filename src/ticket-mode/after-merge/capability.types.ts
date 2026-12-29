/** A runner a check may be routed to, and the capabilities it has. */
export type CheckRunner = Readonly<{ name: string; has: readonly string[] }>;

/** What a verifier run said a check lacks, and the runners to look for it in. */
export type ParkRequest = { capability: string; why: string; runners?: readonly CheckRunner[]; now: number };

/** A check whose ticket request found nothing to file, and what it was asked for. */
export type Declined = Readonly<{ id: string; capability: string; reason: string }>;
