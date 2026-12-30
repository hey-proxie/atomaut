/** The options of `programEnv`: the host file's path, read when `ATOMAUT_HOST` is unset, and the workers' `gh` account folder it declares. */
export interface ProgramEnvironmentOptions { hostFile: () => string; ghConfigDir?: (hostFile: string) => string | null; stateDir?: () => string }

/** The program a command runs, and the arguments it runs with. */
export interface PlannedRun { program: string; args: string[] }

/** What `atomaut <argv>` does: a program to run, or a refusal to print. */
export type InvocationPlan = { run: PlannedRun } | { refusal: string };

/** The tables a command is planned from: each command's program file, the arguments the table supplies before the caller's, and the words that take their place. */
export interface PlanTables { commands?: Readonly<Record<string, string>>; fixedArgs?: Readonly<Record<string, readonly string[]>>; modes?: Readonly<Record<string, readonly string[]>> }
