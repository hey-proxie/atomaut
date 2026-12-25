import type { OnboardDeps as OnboardDependencies } from "../onboard.ts";

/** The settings of a command world: the host file to write, and the fake onboard's deps to replace field by field. */
export type CommandWorldOptions = { host?: Record<string, unknown>; over?: Partial<OnboardDependencies> };
