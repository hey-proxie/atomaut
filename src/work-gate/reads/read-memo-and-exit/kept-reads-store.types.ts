/** One kept pull request detail: when it was read, and the pull request as GitHub gave it. */
export type KeptPr = { readAt: number; pr: any; };

/** One kept list of rows, valid while the signature it was read under still matches. */
export type KeptRows = { signature: string; readAt: number; rows: any[]; };

/** Everything kept for one repository: its pull request details, its rows and its answers. */
export type KeptRepository = { prs?: Record<string, KeptPr>; rows?: KeptRows; answers?: KeptRows; };

/** Anything that may carry a `message`, such as a caught error. */
export type MessageCarrier = { message?: string; };
