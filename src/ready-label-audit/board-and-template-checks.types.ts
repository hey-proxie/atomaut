/** A board item read for the status comparison: its issue number, and its Status name when it has one. */
export type BoardItemStatus = { number: number | null; status: string | null; };

/** A row whose board Status and `ready` label disagree: its number, title, Status, labels, and the kind of disagreement. */
export type StatusLabelDisagreement = { number: number; title: string; status: string; labels: string[]; kind: string; };

/** A `ready` row that row-claim would refuse: its number, title, the template sections it is missing, and the reason. */
export type UnclaimableReadyRow = { number: number; title: string; missing: string[]; reason: string; };
