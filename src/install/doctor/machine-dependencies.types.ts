import type { HealthFigures } from "../../ticket-mode/instance-health/health-figures.ts";

/** What asking whether a local port answers takes: the path asked, and whether only a 2xx counts. */
export type AnsweringOptions = { path?: string; healthy?: boolean };

/** What the board's health route answers: its figures, when it has them. */
export type HealthAnswer = { figures?: HealthFigures | null };
