// @ts-check
/**
 * It imports core's types only (ADR 0001). It is imported only when a host enables the plugin, since the registry reads the manifest's agentOrg data without it.
 */
import type { Publisher } from "../../src/plugins/contracts/publisher.types.ts";
import type { PluginSettings } from "../../src/plugins/manifest.types.ts";
import type { PluginDeps } from "../../src/plugins/manifest.types.ts";
import type { PluginCheck } from "../../src/plugins/manifest.types.ts";
import { slackChecks } from "./checks.ts";
import { ONBOARD_STEPS } from "./onboard.ts";

/** The model and effort the publish run runs on when the block names none: a cheap, quick run, since it only posts. */
export const DEFAULT_MODEL = "haiku";
export const DEFAULT_EFFORT = "low";

const words = (value: unknown, fallback: string): string => (typeof value === "string" && value !== "" ? value : fallback);
const patterns = (value: unknown): readonly string[] => (Array.isArray(value) ? value.filter((pattern): pattern is string => typeof pattern === "string") : []);

/**
 * The Slack publisher for a publish block. It asks Slack nothing: the publish run does the posting.
 * The publish protocol is core's, not Slack's, so `result` hands the outcome to deps.publishing.
 * @param settings the plugin's settings from the publish block: the connectors, model and effort
 * @param deps core's services, here the publishing protocol
 */
export function create(settings: PluginSettings, deps: PluginDeps): Publisher {
  const connectors = patterns(settings.connectors);
  const agent = { model: words(settings.model, DEFAULT_MODEL), effort: words(settings.effort, DEFAULT_EFFORT) };
  return {
    briefText: (request) => deps.publishing.briefText(request),
    connectors: () => connectors,
    agent: () => agent,
    result: (outcomeText, dir) => deps.publishing.result(outcomeText, dir),
  };
}

/**
 * @param settings the plugin's settings from the publish block, which the checks read
 * @param _deps core's services, unused by the checks
 */
export const doctorChecks = (settings: PluginSettings, _deps: PluginDeps): readonly PluginCheck[] => slackChecks(settings);

export const onboardSteps = ONBOARD_STEPS;
