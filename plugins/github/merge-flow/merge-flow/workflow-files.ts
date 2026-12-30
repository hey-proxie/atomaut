import type { ARM_WORKFLOW_PATH as CONTRACT_ARM_WORKFLOW_PATH, MERGE_BOT_WORKFLOW_PATH as CONTRACT_MERGE_BOT_WORKFLOW_PATH } from "../../../../src/plugins/contracts/code-host.ts";

/** The arm workflow's path the contract names (`ARM_WORKFLOW_PATH`); a plugin imports core's types only, so the type holds it to the contract's spelling. */
export const ARM_WORKFLOW_PATH: typeof CONTRACT_ARM_WORKFLOW_PATH = ".github/workflows/auto-arm.yml";

/** The merge bot's path the contract names (`MERGE_BOT_WORKFLOW_PATH`), held to its spelling in the same way. */
export const MERGE_BOT_WORKFLOW_PATH: typeof CONTRACT_MERGE_BOT_WORKFLOW_PATH = ".github/workflows/merge-bot.yml";

/** The query's selection of the merge bot's file on the default branch: null where the repository does not hold it. */
export const MERGE_BOT_FILE = `bot: object(expression: "HEAD:${MERGE_BOT_WORKFLOW_PATH}") { __typename }`;
