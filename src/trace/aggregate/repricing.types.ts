import type { TurnFields } from "./aggregate-fixture.types.ts";

/** The fields of a turn that a repricing test stores with the price it was given at the time. */
export type StoredTurnFields = { when: string; model: string; costUsd: number | null; extra?: Partial<TurnFields>; };
