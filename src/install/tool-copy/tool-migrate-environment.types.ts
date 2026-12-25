/** The environments a machine's test runs in: the one the units were written in, and the one the update runs in. */
export type MachineEnvironments = { unitEnv?: Record<string, string>; updaterEnv?: Record<string, string> };
