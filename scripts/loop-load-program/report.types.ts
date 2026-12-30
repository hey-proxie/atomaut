/**
 * The types of `report.ts`.
 */

import type { Health,RouteTimes } from "./reads.types.ts";

/** The outcome of a run: every read route's times, the last health answer, the rounds made, the `gh` calls the sweeps made, and whether it passed. */
export type Result = Readonly<{ routes: readonly RouteTimes[]; health: Health | null; rounds: number; ghCalls: number; pass: boolean }>;
