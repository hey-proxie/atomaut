/**
 * Types of `pilot.test.ts`: one ticket of the pilot list.
 */
export type PilotEntry = Readonly<{ repo: string; ticket: string; baseSha: string; mergedPr: number }>;
