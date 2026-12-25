/** The idle fill as the board shows it: whether it is on, the runs it queued on this UTC day, and the cap `tickets.idleFill.perDay` sets. */
export type IdleFillFigure = Readonly<{ on: boolean; count: number; cap: number }>;
