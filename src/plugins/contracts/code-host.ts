// @ts-check
export type { ChangeFacts, ChangeRef, CodeHostEvent, CodeHostEventKind, CodeHostPort } from "../../ticket-port/port.ts";
export type { RoleIdentity, HostPlace, WrapperInputs, WrapperFile, WrapperWrite, CodeHostWrapper } from "./code-host-wrapper.types.ts";
export type { FailingCheck, RunningCheck, ReviewDecision, QueueRemoval, PullQueue, PullFeedback } from "./code-host-pull-feedback.types.ts";
export type { CiRun, CiJob, RunArtifact, BranchCiRun, WorkflowRunBrief } from "./code-host-ci-runs.types.ts";
export type { CodeHostRows } from "./code-host-rows.ts";
export type { QueueFailure, QueueFailureJob } from "./code-host.types.ts";
export type { CodeHost } from "./code-host.types.ts";

/** The account the host's dependency bot opens its pull requests as (contract 1.19): the only author {@link CodeHost.openDependencyPulls} returns. */
export const DEPENDENCY_PULL_AUTHOR = "dependabot[bot]";

/** The path of the arm workflow a repository's merge flow holds (contract 1.25), which a pull request adds when it installs the flow. */
export const ARM_WORKFLOW_PATH = ".github/workflows/auto-arm.yml";

/** The path of the merge bot a private repository's merge flow holds (contract 1.27), which a pull request adds when it installs the flow. */
export const MERGE_BOT_WORKFLOW_PATH = ".github/workflows/merge-bot.yml";

