/** The name of a scope of the runs' slice, read: its unit, the time in ms it was made, and whether it is a command's. */
export type ScopeName = Readonly<{ unit: string; time: number; command: boolean }>;
