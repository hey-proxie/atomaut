/** Who asks for a row, as `standsIn` reads it: the seat, the row, the lane owner and the time now. */
export type StandInQuery = { seat: string; row: number; owner: string; now: number };
