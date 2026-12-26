// @ts-check
import type { PluginHealth } from "./health.types.ts";
import type { ClaudePlugin, ClaudePlugins } from "./attention.types.ts";

/**
 * Whether a Claude plugin needs attention: a worker would not get it, nothing can tell whether it does, or its contract disagrees with the host.
 * @param plugin the Claude Code plugin to check
 * @param plugin.loads true when a worker gets it, false when it does not, null when its install cannot be read
 * @param plugin.rows its contract mismatches with the host
 */
export const isClaudeNeedingAttention = ({ loads, rows }: ClaudePlugin): boolean => loads !== true || rows.length > 0;

/**
 * The number of plugins that need attention, one each. A plugin that is whole, disabled or not installed is not counted, and neither is a required concern with no plugin, since the count is of plugins.
 * @param health the plugin health, its concerns and the packages the registry refused
 * @param claude the Claude Code plugins the host file lists
 */
export function attentionOf(health: Pick<PluginHealth, "concerns" | "refused">, claude: ClaudePlugins): number {
  const plugins = health.concerns.flatMap((concern) => concern.plugins);
  const ownFailing = plugins.filter(({ state, checks }) => state === "failed" || checks.some((check) => !check.ok)).length;
  return ownFailing + health.refused.length + claude.plugins.filter(isClaudeNeedingAttention).length;
}
