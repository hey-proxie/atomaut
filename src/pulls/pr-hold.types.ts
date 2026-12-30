/** The pull request a cycle take runs over: the closer's and the held pull request's bodies, and whether the closer can be read. */
export type CycleShape = { closerBody?: string, heldBody?: string, closer?: boolean };

/** The `--until` flag as it was read: the condition it names, or `null`, and the reason it could not be read, if it could not. */
export type UntilFlag = { value: string | null; error?: string; };
