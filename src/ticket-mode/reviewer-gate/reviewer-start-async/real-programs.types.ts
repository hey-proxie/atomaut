/** Runs the verdict door: its script, its arguments and the environment it is given. */
export type VerdictDoorRun = (file: string, arguments_: string[], environment: Record<string, string>) => Promise<void>;
