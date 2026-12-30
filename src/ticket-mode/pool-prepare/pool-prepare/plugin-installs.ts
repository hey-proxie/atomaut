// @ts-check
/**
 * The plugins a run's agent needs: refused when one would not load in its folder, and the installs its session gets noted on the run.
 */

import { hostFactsOf } from "../../plugin-settings/plugin-contract.ts";
import { pluginProblems } from "../../plugin-settings/plugins.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { update } from "../../pool/pool-state.ts";
import { recordPluginCopy } from "../../queue/queue-pins.ts";
import { pluginCopiesOf } from "../pool-pin.ts";

/**
 * Throws when a plugin the worker needs would not load in the folder its agent starts in, or a plugin's declared contract does not match the host's keys.
 * @param context The pool context.
 * @param folder The run's agent folder.
 */
export function refuseUnloadablePlugins(context: PoolContext, folder: string): void {
  const { deps: dependencies, settings } = context;
  const { unreachable, rows } = pluginProblems({ wanted: settings.plugins, folder, host: hostFactsOf(settings) }, { record: dependencies.pluginRecord, agentOrgVersion: dependencies.agentOrgVersion });
  const problems = [...unreachable, ...rows.map(({ why }) => why)];
  if (problems.length > 0) throw new Error(problems.join(" "));
}

/**
 * The conventions plugins' installs this start's session gets, noted on the run for `doctor` (A11-169). Best effort: the install record is read, and never refuses a start.
 * @param context The pool context.
 * @param keys The keys of the tickets the run is recorded for.
 * @param folder The run's agent folder.
 */
export function recordPluginCopies(context: PoolContext, keys: readonly string[], folder: string): void {
  const { deps: dependencies, settings } = context;
  update(context, (queue) => recordPluginCopy(queue, keys, pluginCopiesOf(settings.plugins, folder, dependencies.pluginRecord)));
}
