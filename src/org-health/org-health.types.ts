/** A flag turned on or off, and the signals it watches. */
export type MachineryFlagChange = { name: string; on: boolean; signals?: readonly string[]; };
