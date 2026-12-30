// @ts-check
/**
 * It imports core's types only (ADR 0001). It is imported only when a host enables the plugin, since the registry reads the manifest's agentOrg data without it.
 */
import type { Publisher } from "../../src/plugins/contracts/publisher.types.ts";
import type { PluginDependencies } from "../../src/plugins/manifest.ts";
import type { PluginCheck } from "../../src/plugins/manifest/doctor.types.ts";
import type { PluginSettings } from "../../src/plugins/manifest/module.types.ts";
import { slackChecks } from "./checks.ts";
export { ONBOARD_STEPS as onboardSteps } from "./onboard.ts";

/** The model and effort the publish run runs on when the block names none: a cheap, quick run, since it only posts. */
export const DEFAULT_MODEL = "haiku";
export const DEFAULT_EFFORT = "low";

const words = (value: unknown, fallback: string): string => (typeof value === "string" && value !== "" ? value : fallback);
const patterns = (value: unknown): readonly string[] => (Array.isArray(value) ? value.filter((pattern): pattern is string => typeof pattern === "string") : []);

/**
 * The Slack publisher for a publish block. It asks Slack nothing: the publish run does the posting.
 * The publish protocol is core's, not Slack's, so `result` hands the outcome to dependencies.publishing.
 * @param settings the plugin's settings from the publish block: the connectors, model and effort
 * @param dependencies core's services, here the publishing protocol
 */
export function create(settings: PluginSettings, dependencies: PluginDependencies): Publisher {
  const connectors = patterns(settings.connectors);
  const agent = { model: words(settings.model, DEFAULT_MODEL), effort: words(settings.effort, DEFAULT_EFFORT) };
  return {
    briefText: (request) => dependencies.publishing.briefText(request),
    connectors: () => connectors,
    agent: () => agent,
    result: (outcomeText, directory) => dependencies.publishing.result(outcomeText, directory),
  };
}

/**
 * @param settings the plugin's settings from the publish block, which the checks read
 * @param _dependencies core's services, unused by the checks
 */
export const doctorChecks = (settings: PluginSettings, _dependencies: PluginDependencies): readonly PluginCheck[] => slackChecks(settings);

