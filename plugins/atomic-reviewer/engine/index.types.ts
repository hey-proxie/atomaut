/** The product a review runs on. A model is what an engine runs. */
export type Engine = "codex" | "claude";

/** Until when (epoch ms) a limit message keeps an engine from starting a review. */
export type Holds = Readonly<Partial<Record<Engine, number>>>;
