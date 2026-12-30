// @ts-check
/**
 * The PreToolUse verdict on a Bash command: the command's early refusals, then the refusal list.
 */
import { commandBaseRefusal } from "../../pull-opening/pr-base-rule.ts";
import { canRun, readCommand } from "../../shell-reading/unread-commands.ts";
import { zshSyntaxRefusal } from "../../shell-reading/zsh-syntax.ts";
import { BASH_REFUSALS, BOARD_FILINGS_ROUTE_REFUSAL, BOARD_HOST_ROUTE_REFUSAL, BOARD_KEY_REFUSAL, BOARD_PAIR_ROUTE_REFUSAL, BOARD_PULL_ROUTE_REFUSAL, BOARD_REPO_FILE_ROUTE_REFUSAL, BOARD_ROUTE_REFUSAL, BOARD_SETTINGS_ROUTE_REFUSAL, boardFileWriteRefusal, HOST_INSTALL_REFUSAL, protectedWriteRefusal } from "../bash-refusals.ts";
import { ciWaitRefusal } from "../ci-wait.ts";
import { GH_OPEN } from "../pre-pr-review.ts";
import { heldReadyRefusal, ownReadyRefusal, readyRefusal } from "../ready-refusals.ts";
import { ALLOW, refuse, refuses } from "../refusal.ts";
import type { HookResult } from "../refusal.types.ts";
import type { ToolVerdictOptions } from "../tool-verdicts.types.ts";
import { BOARD_MCP_COMMAND_REFUSAL, BOARD_PAIR_COMMAND_REFUSAL, HOST_SERVICE_REFUSAL, machineRefusalsOf } from "./command-refusals.ts";

/** The verdict on the Bash tool called with `input`: the command's early refusals first, then the machine's refusal list, `options`' own refusals among them. */
export function bashVerdict(input: Record<string, unknown>, options: ToolVerdictOptions): HookResult {
  const { machine = [], approved = [], ready = false, opened = [], held = { urls: [], problem: null }, hostPrograms = [], ticketDir: ticketDirectory, cwd } = options;
  const command = String(input.command ?? "");
  const early = bashEarlyRefusal(command, options);
  if (early !== null) return early;
  const hit = [...BASH_REFUSALS, HOST_INSTALL_REFUSAL, protectedWriteRefusal(hostPrograms), heldReadyRefusal(held.urls, held.problem), ready ? ownReadyRefusal(approved, opened) : readyRefusal(approved), boardFileWriteRefusal({ ticketDir: ticketDirectory, cwd }), BOARD_KEY_REFUSAL, BOARD_ROUTE_REFUSAL, BOARD_PULL_ROUTE_REFUSAL, BOARD_HOST_ROUTE_REFUSAL, BOARD_PAIR_ROUTE_REFUSAL, BOARD_PAIR_COMMAND_REFUSAL, BOARD_SETTINGS_ROUTE_REFUSAL, BOARD_REPO_FILE_ROUTE_REFUSAL, BOARD_FILINGS_ROUTE_REFUSAL, BOARD_MCP_COMMAND_REFUSAL, HOST_SERVICE_REFUSAL, ...machineRefusalsOf(machine, command)]
    .find(refuses(command));
  return hit ? refuse(`refused, because ${hit.why}: ${command.split("\n", 1)[0].slice(0, 120)}`) : ALLOW;
}

/**
 * The refusal the Bash `command` earns before the refusal list, or null when it earns none: a `gh pr create` that is no draft, a `--base` off the default branch `options` names, and a command no one can attend to.
 * A worker does not wait on CI: the board watches the checks and the review and wakes the run on a red required check and on review feedback, so the run ends at its push.
 * @param command the Bash command
 * @param options the verdict's options, which say whether the run is ready-only and which default branch the repository has
 */
function bashEarlyRefusal(command: string, options: ToolVerdictOptions): HookResult | null {
  const { ready = false } = options;
  if (!ready && !/--draft\b/.test(command) && canRun(command, readCommand(command), GH_OPEN)) return refuse("open the pull request as a draft: run the brief's `pr:open create` command with `--draft`");
  const stacked = /(?:--base|-B)/.test(command) ? commandBaseRefusal(command, options.defaultBranch ?? (() => "main")) : null;
  if (stacked !== null) return refuse(stacked);
  const unattendable = ciWaitRefusal(command) ?? zshSyntaxRefusal(command);
  return unattendable === null ? null : refuse(`refused, because ${unattendable}: ${command.split("\n", 1)[0].slice(0, 120)}`);
}
