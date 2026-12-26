/** What a start's model is chosen from: the models that wrote the change, the run's first, and the fallback model of a Codex replacement. */
export type ModelFacts = { authorModels?: readonly string[]; fallbackModel?: string };

/** The model a start names for its engine, when it names one. */
export type ModelOrder = { model?: string };

/** What a Claude start adds to the gate's order: its engine, and the tickets folder its reviewer may not read. */
export type EngineOrder = { engine?: "claude"; hidden?: string };
