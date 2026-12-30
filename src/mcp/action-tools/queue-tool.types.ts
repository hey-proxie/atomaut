/** The part of a queue answer that lists the model and effort it recorded for each key. */
export type QueueAnswerChoices = { choices?: unknown };

/** The model and the effort a queue call names, each when it is given. */
export type NamedModelAndEffort = Readonly<{ model?: string; effort?: string }>;

/** The model and the effort a queue is put on, both known. */
export type ModelAndEffort = Readonly<{ model: string; effort: string }>;
