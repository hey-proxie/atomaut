import type { parseReadings } from "../../org-retro/journal-stats-and-verdicts.ts";

/** One source file of the agent-org tree, with its name and its text. */
export type SourceFile = { name: string; text: string };

/** The counts and the readings file a fixture report is built from. */
export type ReportFixture = { idleTicks: number; merged: number; readings: ReturnType<typeof parseReadings> | undefined };
