/** What one child reading printed: its exit status (null when it was killed) and what it wrote to each stream. */
export type Reading = { status: number | null; stdout: string; stderr: string };

/** A host file that must be refused: how to make it, and the words the refusal must give. */
export type Refusal = { name: string; make: () => string; reason: RegExp };
