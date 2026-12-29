/** How a label of the fake Linear differs from a workspace label in no group: its team, its group's name, or that it is a group itself. */
export type LabelOver = Readonly<{ team?: string; parent?: string; isGroup?: boolean }>;

/** The variables of the label look-up: the names asked for and the team's id. */
export type LookupVariables = Readonly<{ names: string[]; team: string }>;
