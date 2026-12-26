/** The repository, organization and rows each pull request closes, which the keys are read in. */
export type Keys = { rowRepo: string; org: string; prRows: Map<string, number[]>; };

/** The rows an event names, and whether a pull request it names closes no known row. */
export type SubjectsOfEvent = { rows: number[]; unresolved: boolean; };
