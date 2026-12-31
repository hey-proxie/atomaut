/** The ticket hook's own refusals that need no run folder to judge a command. */
import { BOARD_MCP_COMMAND_REFUSAL, BOARD_PAIR_COMMAND_REFUSAL, HOST_SERVICE_REFUSAL } from "../../ticket-mode/hook/bash/command-refusals.ts";
import { BASH_REFUSALS, HOST_INSTALL_REFUSAL } from "../../ticket-mode/hook/bash-refusals.ts";
import { refuses } from "../../ticket-mode/hook/refusal.ts";

const HOOK_REFUSALS = [...BASH_REFUSALS, HOST_INSTALL_REFUSAL, BOARD_MCP_COMMAND_REFUSAL, BOARD_PAIR_COMMAND_REFUSAL, HOST_SERVICE_REFUSAL];

export const isRefusedByHook = (command: string): boolean => HOOK_REFUSALS.some(refuses(command));
