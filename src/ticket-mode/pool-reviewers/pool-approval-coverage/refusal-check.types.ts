// @ts-check

/** The address of the failing `deliberateRefusals` job (null when the host names none), as `refusalCheckOf` found it. */
export type RefusalCheck = Readonly<{ detailsUrl: string | null }>;

/** The details link a refusal check carries, if it has one. */
export type RefusalDetails = { detailsUrl?: unknown };
