/** The block a re-review answers, with the time it was posted. */
export type PostedBlock = Readonly<{ at: number }>;

/** When a re-review was started, and the block it answered. */
export type RereviewStart = Readonly<{ now?: number; answered?: string }>;

/** The block that was answered, and when the re-review is due. */
export type RereviewDue = Readonly<{ answered: string; now?: number }>;
