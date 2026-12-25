import type { Scenario } from "./scenarios.types.ts";

/** What the command prints, where, and the code it exits with. */
export type CommandResult = Readonly<{ stdout: string; stderr: string; code: 0 | 1 | 2 }>;

/** The scenarios a command run picks: the chosen ones, or the names it does not know. */
export type ScenarioChoice = Readonly<{ chosen: Scenario[] } | { unknown: string[] }>;
