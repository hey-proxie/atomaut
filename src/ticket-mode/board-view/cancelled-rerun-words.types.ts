/** What a rerun of cancelled runs is worded from: the pull request, the head they blocked it at, the required checks they were runs of, why the code host would not rerun them, in its first line, when it would not, and that the board has stopped rerunning them. */
export type CancelledRerun = Readonly<{ url: string; head: string; checks: readonly string[]; refused?: string; stopped?: true }>;

/** That the board stopped rerunning the cancelled runs of a pull request at a head (A11-403), by the pull request's address in the run's `cancelledRerunStopped`: the head, and the line the card shows. */
export type CancelledStop = Readonly<{ head: string; note: string }>;
