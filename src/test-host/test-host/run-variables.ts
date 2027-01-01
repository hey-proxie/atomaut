/** The names of the variables of a run that no test may see, and the drop of them from a test run's environment. */
import { MEMORY_FOLDER_ENV, SESSION_TMPDIR_ENV } from "../../ticket-mode/memory-folder/environment.ts";
import { CORES_ENV, JOBS_ENV, MEMORY_ENV, RUN_ENV, RUN_NAMESPACE_ENV, SHARE_ENV } from "../../ticket-mode/jobserver/budget-arguments.ts";

/** The host file the run laid. A process whose `ATOMAUT_HOST` is this one already has its fixture, so it lays nothing and watches nothing of it. */
export const TEST_HOST_LAID_ENV = "ATOMAUT_TEST_HOST_LAID";

/** A ticket worker's other name for the live host file (`ticket-mode/worktree-command.ts`): taken out of a test run, not replaced. */
export const TICKET_HOST_ENV = "ATOMAUT_TICKET_HOST";

/**
 * A TICKET RUN'S VARIABLES THAT NEVER REACH A TEST (A11-587), taken out of the run's environment and never replaced. CI has none of them. A test that finds
 * `ATOMAUT_TICKET` runs `project-config.ts` in ticket-only mode, and one that finds `GH_CONFIG_DIR` runs its `gh` as the workers' account.
 */
const TICKET_RUN_ENV = [TICKET_HOST_ENV, "ATOMAUT_TICKET", "GH_CONFIG_DIR"] as const;

/**
 * WHAT `atomaut budget run` TELLS ITS COMMAND (HEY-546), taken out of the environment of a run as it is laid. CI has none of it, and a whole run is now under a lease however it was started: a test that found these
 * took itself to be inside that lease. They are taken out only when a host is laid, so that a test may still give them to a process of its own.
 */
const BUDGET_RUN_ENV = [RUN_ENV, RUN_NAMESPACE_ENV, JOBS_ENV, CORES_ENV, MEMORY_ENV, SHARE_ENV] as const;

/**
 * WHAT THE `gh` WRAPPER ROUTES BY BESIDES `GH_CONFIG_DIR` (HEY-133), taken out of the run's environment the same way. On the agents host the `gh` first on `PATH` is
 * `plugins/github/wrapper/gh`: a call with no `GH_CONFIG_DIR` goes to the workers' App when `HERDR_WORKSPACE_ID` is set, and `ATOMAUT_GH_ROLE` names a role's App
 * outright. With `GH_CONFIG_DIR` and the workspace id both gone the wrapper refuses before `gh-real` and before its ledger. CI has neither variable.
 */
const GH_ROUTING_ENV = ["HERDR_WORKSPACE_ID", "ATOMAUT_GH_ROLE"] as const;

/** WHAT A REVIEWER'S SEAT CARRIES: the instance its verdict door claims as. A test that runs the door with it sees one `gh` call more than CI does. */
const REVIEWER_SEAT_ENV = ["ATOMAUT_INSTANCE"] as const;

/**
 * WHAT MOVES A SESSION'S SMALL FOLDERS TO MEMORY (HEY-661, ADR 0037). The session's preload makes a test's folder in `/dev/shm` and leaves a link of its name in `TMPDIR`, which removing the folder does not
 * take away, so a test that lists `TMPDIR` found it. The preload reads both at each call.
 */
const MEMORY_FOLDER_RUN_ENV = [MEMORY_FOLDER_ENV, SESSION_TMPDIR_ENV] as const;

/** Take out of `environment` what sends a session's folders to memory, so the run and all it starts make theirs in `TMPDIR`. */
export function dropMemoryFolderVariables(environment: NodeJS.ProcessEnv): void {
  for (const name of MEMORY_FOLDER_RUN_ENV) Reflect.deleteProperty(environment, name);
}

/** Take out of `environment` what an agent's run carries, and what a `budget run` told its command. */
export function dropRunVariables(environment: NodeJS.ProcessEnv): void {
  dropAgentRunVariables(environment);
  for (const name of BUDGET_RUN_ENV) Reflect.deleteProperty(environment, name);
}

/**
 * Take out of `env` what an agent's run carries and no test may see: a ticket run's variables, the ones `gh` is routed by, and a reviewer seat's.
 * @param environment the environment to take the agent's run variables out of
 */
export function dropAgentRunVariables(environment: NodeJS.ProcessEnv): void {
  for (const name of [...TICKET_RUN_ENV, ...GH_ROUTING_ENV, ...REVIEWER_SEAT_ENV]) Reflect.deleteProperty(environment, name);
}
