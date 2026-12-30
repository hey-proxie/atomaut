/** The jobs, pushes and weighted minutes of some CI work: macOS minutes counted ten times, Windows two, as GitHub bills. */
export type CiFigures = Readonly<{ pushes: number; jobs: number; weighted: number }>;

/** A run's CI as the card words it: the run's figures and its ticket's, the ticket's budget in weighted minutes (0 for none), and where the ticket stands against it: `over` the budget, or `held` at twice it. */
export type CiView = Readonly<{ run: CiFigures; ticket: CiFigures; budget: number; state: "ok" | "over" | "held" }>;
