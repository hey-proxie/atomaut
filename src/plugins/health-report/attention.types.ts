import type { ContractRow } from "../../ticket-mode/plugin-settings/plugin-contract.ts";
import type { Contract } from "../../ticket-mode/plugin-settings/plugin-contract.types.ts";
import type { PluginInstall } from "../../ticket-mode/plugin-settings/plugins.types.ts";

/**
 * A plugin of `tickets.plugins`, as the page draws it. `loads` is true when a worker gets it, false when it does not (`why` names the fix), and null when the install record cannot be read, so
 * its health is unknown. `contract` is what it declares, or null when it declares none (or one that is malformed, which `rows` says). `rows` are its contract mismatches.
 */
export type ClaudePlugin = Readonly<{
  entry: string;
  name: string;
  loads: boolean | null;
  why: string | null;
  installs: readonly PluginInstall[];
  contract: Contract | null;
  rows: readonly ContractRow[];
}>;

/** The Claude Code plugins the host file lists. `readable` is false when Claude Code's install record cannot be read, so every plugin's health is unknown. */
export type ClaudePlugins = Readonly<{ readable: boolean; plugins: readonly ClaudePlugin[] }>;
