/** A hook or `pr:open` refusal holds a rule only when the real function refuses the entry's example command. Each is on one path, so it never enforces a whole rule. */
import { draftRefusal } from "../../pr-open/tree-and-author-refusals/create-only-refusals.ts";
import { BOARD_MCP_COMMAND_REFUSAL, BOARD_PAIR_COMMAND_REFUSAL, HOST_SERVICE_REFUSAL } from "../../ticket-mode/hook/bash/command-refusals.ts";
import { BASH_REFUSALS, HOST_INSTALL_REFUSAL } from "../../ticket-mode/hook/bash-refusals.ts";
import { refuses } from "../../ticket-mode/hook/refusal.ts";
import type { Finding, HookEnforcer, PrOpenEnforcer } from "./audit.types.ts";

/** The hook's refusals that need no run folder to judge a command. */
const HOOK_REFUSALS = [...BASH_REFUSALS, HOST_INSTALL_REFUSAL, BOARD_MCP_COMMAND_REFUSAL, BOARD_PAIR_COMMAND_REFUSAL, HOST_SERVICE_REFUSAL];

const isRefused = ({ kind, command }: HookEnforcer | PrOpenEnforcer): boolean =>
  kind === "hook" ? HOOK_REFUSALS.some(refuses(command)) : draftRefusal("create", command.split(/\s+/v), "") !== null;

/**
 * Whether the refusal refuses the example command.
 * @param enforcer the refusal's kind and the example
 */
export function refusalFinding(enforcer: HookEnforcer | PrOpenEnforcer): Finding {
  const [name, path] = enforcer.kind === "hook" ? ["the ticket hook", "in a ticket run"] : ["pr:open", "when a pull request is opened with pr:open"];
  if (!isRefused(enforcer)) return { state: "unverified", why: `${name} does not refuse \`${enforcer.command}\`` };
  return { state: "blocks", cites: `${name} refuses \`${enforcer.command}\``, runs: path, limit: `holds only ${path}` };
}
