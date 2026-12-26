/** One finding of the agent host's drift check: the unit it is about, what is wrong with it, and the detail said with it. */
export type HostDriftFinding = { unit: string; problem: string; detail: string; };

/** The REST reads a tick made, and how many of them came back `304`. */
export type RestReadTally = { asked: number; notModified: number; };

/** The listings one other scope could not read: the names of its refused lanes. */
export type OtherScopeRefusals = { refused: string[]; };

/** The lanes a tick could not read: those whose read was refused, and those that pacing skipped. */
export type UnreadLanes = { refused: string[]; paced: string[]; };

/** Whether this tick's own reads carry the shared-outage shape. */
export type OutageFlag = { outage: boolean; };

/** The primary's two lanes and each other scope's refusals, for naming the lanes a tick could not read. */
export type UnreadLanesInput = { prs: any[] | null; readyRows: any[] | null; others: OtherScopeRefusals[]; };

/** The tick's reads for the shared-outage reading, where `null` is a refused read, and the other scopes' refusals. */
export type OutageThisTickInput = { prs: any[] | null; readyRows: any[] | null; promotableRows: any[] | null; chairmanBlocked: any[] | null; openRows: any[] | null; claimedComments: any[] | null; offBoard: any[] | null; others: OtherScopeRefusals[]; primaryRead?: boolean; };
