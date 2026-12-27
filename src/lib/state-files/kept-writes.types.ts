/** The text of a state file, `null` when there is none. */
export type KeptText = string | null;

/** A write asked and not yet on the drive. */
export interface Unlanded {
  readonly text: string;
}

/** How many writes failed since the start, and what the last of them threw. */
export type Failed = Readonly<{ count: number; error: unknown }>;
