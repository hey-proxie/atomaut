/** The declared stance of an order: it asks for a decision, it is an FYI, nothing is declared, or a programmatic caller orders it. */
export type Stance = "decision" | "fyi" | "undeclared" | "order";

/** The stance names, each with its value, as {@link STANCE} holds them. */
export type StanceValues = { DECISION: "decision"; FYI: "fyi"; UNDECLARED: "undeclared"; ORDER: "order"; };

/** What {@link parseStance} makes of the arguments: the stance and the arguments left over, or the refusal when both flags are given. */
export type StanceParse = { stance: Stance; rest: string[]; refusal?: undefined; } | { refusal: string; };
