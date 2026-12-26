import type { StartedAnyway } from "../../ticket-mode/decisions/start-anyway-route.types.ts";

/** What the board answers to a start-anyway: the decision it recorded. */
export type StartAnywayAnswer = { startedAnyway: StartedAnyway };

/** The body a start-anyway is sent with: the reason, and who asked when it was given. */
export type StartAnywayBody = Readonly<{ reason: string; who?: string }>;
