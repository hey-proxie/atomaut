import type { FedTrouble } from "../../../wait-on/index.types.ts";

/** What the delivery of a prompt to a worker was: whether it was told, and the refusal, if it was not. */
export type Delivery = Readonly<{ told: boolean; refusal: string | null }>;

/** What a fed record is judged against: the troubles fed before, the time, and the delivery of the prompt. */
export type FedJudgement = { before: Readonly<Record<string, FedTrouble>>; now: number; delivery: Delivery };

/** What telling the worker of the troubles gave: the troubles fed, and whether a prompt went out. */
export type WorkerTellOutcome = { fed: Record<string, FedTrouble>; prompted: boolean };
