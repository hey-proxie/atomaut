import type { GatherRule } from "../../settings/index.types.ts";

/** What a board of the gathered tests is given: its runs' findings, the host's rules, the cap, how old the findings are and the limit past which a ticket says so. */
export type BoardGiven = Readonly<{ findings?: readonly Written[]; rules?: readonly GatherRule[]; dailyCap?: number; ageDays?: number; staleDays?: number }>;

/** A finding as a test writes it, with the run that found it. */
export type Written = Readonly<{ run: string; title: string; description: string }>;

/** The filing settings of a test's board, to change between passes. */
export type Filing = { gather?: GatherRule[] };

/** The guide's example of the setting. */
export type Guide = Readonly<{ tickets: unknown }>;
