/** A planner's round that is settled: what it is called, how its decision is read, and how the decision is recorded on the run. */
export type PlannerSettling<Decided> = Readonly<{ what: string; decide: () => Promise<Readonly<{ decided: Decided } | { refused: string }>>; record: (key: string, decided: Decided) => void }>;

/** A planner's round that left no decision the board can take: its name and the reason it was refused. */
export type UndecidedRound = Readonly<{ what: string; refused: string }>;
