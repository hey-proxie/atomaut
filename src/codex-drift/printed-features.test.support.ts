/** What `codex features list` prints, as the drift check's tests read it. */

/** The rows that are the same in both builds: a two-word stage and a one-word stage, so the default is read from the LAST column. */
export const SHARED = `agent_message_board                      under development  false
analytics_plan_history                   experimental       false
apply_patch_freeform                     removed            false
guardianv2                               under development  false
shell_tool                               stable             true
`;
export const CLI_FEATURES = `${SHARED}api_key_model_discovery                  under development  false
guardianv2.thread_context                stable             true
write_stdin_approval                     under development  false
`;
