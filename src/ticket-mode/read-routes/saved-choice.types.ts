// @ts-check
import type { RunChoice } from "../queue/queue-entries-and-outcomes.ts";

/**
 * The settings' choices: the model and effort a ticket queued from now on runs with, those a ticket planned first is planned with, and those a
 * new-ticket request is written with. The writer's are absent until one is chosen, and the host file's are in force then.
 */
export type SavedChoice = RunChoice & Readonly<{ planModel: string; planEffort: string; writerModel?: string; writerEffort?: string }>;
