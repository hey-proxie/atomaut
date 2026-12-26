/** How the fake machine behaves: `broken` makes every herdr call fail. */
export type SeatHostOptions = { broken?: boolean };

/** The part of a host-check finding that names the unit it is about. */
export type UnitFinding = { unit: string };
