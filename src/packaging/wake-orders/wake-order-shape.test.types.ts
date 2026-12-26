/** One order as the work gate builds it: its cause, when it has one, and its text. */
export type Order = { cause?: string; prompt: string };
/** The options of a spawned order: the instance it is for and the extra fields it carries. */
export type SpawnedOrderOptions = { label?: string; extra?: object };
