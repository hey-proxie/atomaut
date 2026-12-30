// @ts-check
import type { PluginCheck } from "../../src/plugins/manifest/doctor.types.ts";
import type { PluginSettings } from "../../src/plugins/manifest/module.types.ts";

const ok = (name: string, detail: string): PluginCheck => ({ name, ok: true, detail, fix: null });
const failed = (name: string, detail: string, fix: string): PluginCheck => ({ name, ok: false, detail, fix });

/** The command that sets the publish run, with the placeholders named. */
export const RUN_FIX = String.raw`atomaut plugin config slack run='<the publish run\'s instruction, naming {prs} and {dir}>'`;

/** The command that sets the connectors the publish run may call. */
export const CONNECTORS_FIX = "atomaut plugin config slack connectors='[\"^mcp__<server>__<send tool>\"]'";

/**
 * Whether the publish run's instruction names both places it is filled in. The host-file reader refuses a run that does not name both, so the board never starts with one.
 * @param run the publish run's instruction, as configured
 */
export const isRun = (run: unknown): run is string => typeof run === "string" && run.includes("{prs}") && run.includes("{dir}");

/**
 * Whether the connectors are a non-empty list of anchored patterns.
 * @param connectors the connectors the publish run may call, as configured
 */
export const isConnectors = (connectors: unknown): connectors is readonly string[] => Array.isArray(connectors) && connectors.length > 0 && connectors.every(isConnectorPattern);

/**
 * Whether a pattern is an anchored regular expression: it starts `^mcp__` and compiles.
 * @param pattern one connector pattern, as configured
 */
function isConnectorPattern(pattern: unknown): pattern is string {
  return typeof pattern === "string" && pattern.startsWith("^mcp__") && isRegExpSource(pattern);
}

/** Whether `source` compiles as a regular expression. */
function isRegExpSource(source: string): boolean {
  try {
    new RegExp(source);
    return true;
  } catch {
    return false;
  }
}

/**
 * The rows of the Slack publisher for its block's settings: what doctor and the Settings page say of the plugin when it is enabled. Each failure names the exact `atomaut plugin config slack …` command that fixes it.
 * @param settings the plugin's block settings
 */
export function slackChecks(settings: PluginSettings): PluginCheck[] {
  const { run, connectors } = settings;
  const isNoConnector = connectors === undefined || (Array.isArray(connectors) && connectors.length === 0);
  return [
    isRun(run) ? ok("slack run", "the publish run's instruction names {prs} and {dir}")
      : failed("slack run", run === undefined ? "the publish block names no run" : "the publish run's instruction must name {prs}, filled in with the pull requests, and {dir}, filled in with its folder", RUN_FIX),
    isConnectors(connectors) ? ok("slack connectors", `the publish run may call ${connectors.length === 1 ? "one connector pattern" : `${connectors.length} connector patterns`}, ${connectors.join(", ")}`)
      : failed("slack connectors", isNoConnector ? "the publish block names no connector, so the publish run has no tool to post with"
        : "connectors must be a list of patterns anchored at \"^mcp__\", each a regular expression", CONNECTORS_FIX),
  ];
}
