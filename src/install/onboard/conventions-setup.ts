/**
 * Installs the conventions plugin a profile names, and reads what the plugin provides into the tickets onboard writes.
 */
import { join } from "node:path";
import { readPluginContract } from "../../ticket-mode/plugin-settings/plugin-contract.ts";
import type { Contract } from "../../ticket-mode/plugin-settings/plugin-contract.types.ts";
import type { OnboardOutput } from "./onboard-output.ts";
import type { Profile } from "./onboard-profile.ts";
import { type ConventionsStep, installConventions, stateOfRecord } from "../programs/plugin-install.ts";
import type { Session } from "./run-inputs.ts";

/**
 * Installs the conventions plugin `profile` names and reads what came of it: `plugin` is the install step, null when `profile` names no conventions, and
 * `contract` what the installed plugin provides, null when it has none. `profile` is the profile being set up and `deps` the session's dependencies.
 */
export function conventionsSetup(profile: Profile | null, deps: Session): { plugin: ConventionsStep | null; contract: Contract | null } {
  const plugin = profile?.conventions === undefined ? null : installPlugin(profile.conventions, deps);
  if (plugin !== null) sayConventions(profile?.conventions?.plugin ?? "", plugin, deps.say);
  const contract = plugin?.installPath === null || plugin === null ? null : contractOf(plugin.installPath, deps);
  return { plugin, contract };
}

/**
 * The settings the conventions plugin adds to the tickets onboard writes: `pluginKeys` are the contract's keys, empty when no plugin is installed, and
 * `prReview` the skill the profile asks for when it sets `prReview`. `profile` is the profile, `plugin` the install step and `contract` what it provides.
 */
export function conventionSettings(profile: Profile | null, plugin: ConventionsStep | null, contract: Contract | null): { pluginKeys: Record<string, unknown>; prReview: string | undefined } {
  const pluginKeys = plugin?.installPath === null || plugin === null ? {} : conventionKeys(profile?.conventions?.plugin ?? "", contract);
  const prReview = profile?.conventions?.prReview === true ? contract?.provides.prReview?.skill : undefined;
  return { pluginKeys, prReview };
}

/**
 * The keys a conventions plugin sets: the plugin, and the plan's file pattern with the planner and writer runs its contract provides.
 * @param plugin the conventions plugin's name
 * @param contract what the installed plugin provides, or null when it has none
 */
function conventionKeys(plugin: string, contract: Contract | null): Record<string, unknown> {
  const planner = contract?.provides.planner;
  const writer = contract?.provides.writer;
  return {
    plugins: [plugin],
    ...(planner === undefined ? {} : {
      plan: "-plan-[^/]*\\.md$",
      planner: { run: `Run the ${planner.skill} skill with this request: unattended: plan {keys} into {dir}` },
    }),
    ...(writer === undefined ? {} : { writer: { run: `Run the ${writer.skill} skill for this request: {request}. Write each draft under {dir}/drafts.` } }),
  };
}

/**
 * The contract the plugin declares in its installed manifest, or null when it declares none this reads; a malformed one is said, and not used.
 * @param installPath the folder the plugin is installed in
 * @param deps the session's dependencies
 */
function contractOf(installPath: string, deps: Session): Contract | null {
  const read = readPluginContract(installPath, { read: deps.readFile });
  if (read.kind === "found") return read.contract;
  if (read.kind === "malformed") deps.say.failed("The conventions plugin's skills are not set", `its declared contract is malformed: ${read.why}`);
  return null;
}

/**
 * Says the conventions plugin's install: ready when it loads for a worker's session, else the last thing it said (what went wrong and what to run) as the fix.
 * @param plugin the conventions plugin's name
 * @param step the install step's result
 * @param say where the line is said
 */
function sayConventions(plugin: string, step: ConventionsStep, say: OnboardOutput): void {
  if (step.installPath === null) say.failed(`The conventions plugin ${plugin} is not installed`, step.lines.at(-1) ?? "");
  else say.done(`Conventions plugin ready: ${plugin}`, ...step.lines);
}

/**
 * The conventions plugin's install, as onboard runs it: from its repository, for every session, and read back (`plugin-install.ts`).
 * @param conventions the profile's conventions plugin, with its marketplace
 * @param deps the session's dependencies
 */
function installPlugin(conventions: NonNullable<Profile["conventions"]>, deps: Session): ConventionsStep {
  return installConventions({ plugin: conventions.plugin, repo: conventions.marketplace }, {
    run: deps.run,
    stateOf: stateOfRecord(deps.home, { read: deps.readFile, exists: deps.exists, record: join(deps.home, ".claude", "plugins", "installed_plugins.json") }),
  }, deps.ghAs({}));
}
