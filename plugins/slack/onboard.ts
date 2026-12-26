// @ts-check
import type { StepResult } from "../../src/plugins/manifest.types.ts";
import type { PluginSettings } from "../../src/plugins/manifest.types.ts";
import type { OnboardStep } from "../../src/plugins/manifest.types.ts";
import { isConnectors, isRun } from "./checks.ts";

/** The command that sets both, said when onboard cannot ask. */
const CONFIG_COMMAND = String.raw`atomaut plugin config slack run='<the publish run\'s instruction, naming {prs} and {dir}>' connectors='["^mcp__<server>__<send tool>"]'`;

const patternsOf = (answer: string): string[] => answer.split(/[\s,]+/).filter((pattern) => pattern !== "");

/**
 * A step that is not ok is said and does not stop onboard.
 * A profile's publisher other than `none` is written into the profile by hand, so a profile never asks this step's questions.
 */
export const ONBOARD_STEPS: readonly OnboardStep[] = [
  {
    name: "the publish run",
    explain: "Asks for the publish run's instruction and the connector tools it may post with, when the publish block lacks either; without a terminal it says the `atomaut plugin config slack` command that sets them.",
    async run(settings: PluginSettings, dependencies): Promise<StepResult> {
      if (isRun(settings.run) && isConnectors(settings.connectors)) return { ok: true, detail: "" };
      if (!dependencies.interactive || dependencies.answered) return { ok: false, detail: `the Slack publisher has no run or no connectors: run \`${CONFIG_COMMAND}\`` };
      const answeredRunText = await dependencies.ask("The publish run's instruction, naming {prs} (the pull requests, one per line) and {dir} (its folder): ");
      const answeredRun = answeredRunText.trim();
      const answeredConnectors = patternsOf(await dependencies.ask("The connector tools the publish run may call, patterns starting ^mcp__ separated by spaces: "));
      const run = answeredRun === "" ? settings.run : answeredRun;
      const connectors = answeredConnectors.length === 0 ? settings.connectors : answeredConnectors;
      if (!isRun(run) || !isConnectors(connectors)) return { ok: false, detail: `the Slack publisher still has no usable run or connectors: run \`${CONFIG_COMMAND}\`` };
      return { ok: true, detail: "the publish run is set", settings: { run, connectors } };
    },
  },
];
