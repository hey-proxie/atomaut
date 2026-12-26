// @ts-check
/** An outcome a run ends on, as the test names its kind. */
export type OutcomeRecord = { kind: string };

/** Whether a run is a new-ticket run that carries the writer's mark, and the mode the mark names. */
export type WriterRunOptions = Readonly<{ writer: boolean; mode?: string }>;
