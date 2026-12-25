/** A merge-queue position: where the pull request stands in the queue, when it is queued. */
export type PrQueue = { position?: number; };

/** The arm state of a pull request: whether auto-merge is armed (null when unreadable), and its queue reading if any. */
export type ArmedRow = { armed: boolean | null; queue?: PrQueue | null; };

/** One open pull request as the table prints it: its counted `behind`, red checks, arm state and holds. */
export type OpenPrRow = ArmedRow & {
  number: number; owner: string; behind: number | null; red: string[] | null;
  holders: string[];
};
