/** herdr's claude, codex and opencode integrations: what herdr says of each, and the re-install of one that is outdated or missing. */

import { levelLine } from "../../lib/text/level-line.ts";
import { firstLine } from "../herdr/herdr-program.ts";
import { isUnknownToHerdr } from "../herdr/herdr-status.ts";
import type { IntegrationRead, IntegrationState } from "../herdr-upkeep.types.ts";
import type { HerdrUpkeepDependencies, Lines } from "./upkeep-seams.types.ts";

/** The herdr integrations atomaut needs: the agents it runs (`opencode` since 2026-12-06, when a row could first name it; herdr 0.9.3 lists it `current (v13)`). */
export const HERDR_INTEGRATIONS = ["claude", "codex", "opencode"] as const;
export type HerdrIntegration = (typeof HERDR_INTEGRATIONS)[number];

/**
 * The command that installs (or reinstalls) one integration: what a failure and a failing doctor row name.
 * @param name the integration
 */
export const integrationInstallCommand = (name: HerdrIntegration): string => `herdr integration install ${name}`;

export function keepIntegrations(dependencies: HerdrUpkeepDependencies, lines: Lines): void {
  const read = integrationsNow(dependencies);
  if ("why" in read) {
    lines.failed.push(`could not read \`herdr integration status\` (${read.why}), so herdr's integrations were not checked`);
    return;
  }
  const wanted = dependencies.integrations();
  noteOpencode(dependencies, lines, wanted);
  const stale = read.states.filter((state) => wanted.includes(state.name) && state.state !== "current" && !isUnknownToHerdr(state));
  for (const before of stale) reinstallIntegration(dependencies, lines, before);
}

/**
 * Says once that a host without opencode has no opencode integration, which is not an error.
 * @param dependencies what upkeep runs
 * @param lines what the run says
 * @param wanted the integrations this host wants
 */
function noteOpencode(dependencies: HerdrUpkeepDependencies, lines: Lines, wanted: readonly HerdrIntegration[]): void {
  const noOpencode = wanted.includes("opencode") ? null : levelLine("herdr's opencode integration is not installed: this host has no opencode", "info");
  dependencies.standing("herdr:opencode", noOpencode, (line) => {
    lines.said.push(line);
  });
}

/**
 * The integrations as herdr says them now, or why `herdr integration status` could not be read.
 * @param dependencies what upkeep runs
 */
function integrationsNow(dependencies: HerdrUpkeepDependencies): IntegrationRead {
  const status = dependencies.herdr(["integration", "status"]);
  return status.status === 0 ? { states: integrationStates(status.stdout) } : { why: firstLine(status) };
}

/**
 * The state of each of `HERDR_INTEGRATIONS` in the text of `herdr integration status`, which prints one line per agent: `claude: current (v10) (<path>)`, `claude: outdated (v8 < v10)`,
 * `pi: not installed (<path>)`. A name with no line, or a line that is neither current nor outdated, is MISSING: an install is idempotent, so what is not known to be current is installed.
 * @param statusText the text of `herdr integration status`
 */
export function integrationStates(statusText: string): IntegrationState[] {
  const said = new Map<string, string>();
  for (const line of statusText.split("\n")) {
    const match = /^([a-z0-9-]+):\s*(.*)$/.exec(line.trim());
    if (match !== null) said.set(match[1], match[2]);
  }
  return HERDR_INTEGRATIONS.map((name) => stateOf(name, said.get(name)));
}

function stateOf(name: HerdrIntegration, said: string | undefined): IntegrationState {
  const match = said === undefined ? null : /^(current|outdated)\b(?:\s*(\([^)]*\)))?/.exec(said);
  if (match === null) return { name, state: "missing", detail: said === undefined ? "not listed by herdr" : said.replace(/\s*\(\/[^)]*\)$/, "") || "no state given" };
  const state = match[1] as "current" | "outdated";
  return { name, state, detail: match[2] === undefined ? state : `${state} ${match[2]}` };
}

function reinstallIntegration(dependencies: HerdrUpkeepDependencies, lines: Lines, before: IntegrationState): void {
  const installed = dependencies.herdr(["integration", "install", before.name]);
  if (installed.status !== 0) {
    lines.failed.push(`herdr's ${before.name} integration is ${before.detail}, and \`${integrationInstallCommand(before.name)}\` failed: ${firstLine(installed)}`);
    return;
  }
  const after = integrationAfter(dependencies, before.name);
  if (after?.state === "current") lines.said.push(`reinstalled herdr's ${before.name} integration (it was ${before.detail}; now ${after.detail})`);
  else lines.failed.push(`\`${integrationInstallCommand(before.name)}\` ran, but herdr's ${before.name} integration is still ${after?.detail ?? "not readable"}`);
}

/**
 * The state of the integration `name` as herdr says it now, or undefined when the status cannot be read.
 * @param dependencies what upkeep runs
 * @param name the integration
 */
function integrationAfter(dependencies: HerdrUpkeepDependencies, name: HerdrIntegration): IntegrationState | undefined {
  const read = integrationsNow(dependencies);
  return "states" in read ? read.states.find((state) => state.name === name) : undefined;
}
