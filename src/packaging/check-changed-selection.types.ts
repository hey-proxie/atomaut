/** The setup entries the rstest config names, when it names any. */
export interface RunnerSetupConfig { globalSetup?: string[]; setupFiles?: string[] }

/** The glob patterns the rstest config includes in the suite, when it names any. */
export interface SuiteIncludeConfig { include?: string[] }
