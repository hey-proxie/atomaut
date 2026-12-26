/** A change of a ticket's description that the board has just seen, and when. */
export type LandedDecision = Readonly<{ before: string | undefined; after: string; now: number }>;

/** A pull request's head, and when its reviewer last looked at it. */
export type HeadLooked = Readonly<{ url: string; head: string; since: number | undefined }>;

/** The lines a person added to a ticket's Decisions that the board had not seen, and when it saw them. */
export type Heard = Readonly<{ added: readonly string[]; now: number }>;
