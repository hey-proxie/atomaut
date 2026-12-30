import { ARM_WORKFLOW_PATH, MERGE_BOT_FILE } from "./workflow-files.ts";

/** What {@link readMergeFlows} asks of each repository: the setting, whether it is private, the default branch and whether its head holds the arm workflow (`object`) and the merge bot (`bot`), each null where the file is not. */
export const FLOW_FIELDS = `autoMergeAllowed isPrivate defaultBranchRef { name } object(expression: "HEAD:${ARM_WORKFLOW_PATH}") { __typename } ${MERGE_BOT_FILE}`;
