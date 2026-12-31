/** What a switch does to the plugin it leaves: released before the save, put back when the save fails, and its own terminal address dropped. */

import { attempt, messageOf } from "../../../lib/attempt.ts";
import type { saveEdit } from "../../../ticket-mode/settings-view/settings-edit.ts";
import type { Change } from "../../../ticket-mode/settings-view/settings-edit.types.ts";
import { SettingsEditRefusalError } from "../../../ticket-mode/settings-view/settings-edit/file-reading.ts";
import type { StepResult } from "../../manifest/module.types.ts";
import type { Outgoing, SaveOrRestoreInput } from "../cli.types.ts";
import type { Plan } from "../manage.types.ts";
import { PluginCommandRefusalError } from "../manage/refusal.ts";

/**
 * Whether a release took anything off the machine: one that said nothing took nothing, so there is nothing to put back.
 * @param released the release's answer, or null when there was no release
 */
export const didRemoveSomething = (released: StepResult | null): released is StepResult => released !== null && released.detail !== "";

/**
 * The changes of a plan, with the `terminal` a switch drops when it names the machine of the plugin the switch leaves.
 * @param plan the plan whose changes are kept
 * @param outgoing the plugin the switch leaves, or null when it leaves none
 */
export function withoutOwnTerminal(plan: Plan, outgoing: Outgoing | null): readonly Change[] {
  const own = plan.ownTerminal;
  if (own === undefined || outgoing === null || !doesNameMachine(own.address, outgoing.machineName)) return plan.changes;
  return plan.changes.filter((change) => change.key !== own.key);
}

/**
 * Whether a `terminal` template names `machineName`, the machine the plugin it was written for answered to: the plugin's own address, which the next plugin cannot serve.
 * @param address the `terminal` template's address
 * @param machineName the machine the plugin answered to, or null when it has none
 */
function doesNameMachine(address: string, machineName: string | null): boolean {
  if (machineName === null) return false;
  const url = attempt(() => new URL(address.replaceAll(/\{[a-z]+\}/g, "x")));
  return url.ok && url.value.hostname === machineName;
}

/**
 * Releases the plugin a change leaves, now that the readers have accepted the change. REFUSES, with the plugin's words, when it cannot.
 * The plugin is released before it is switched off, so a release that cannot run refuses the change, and the file and the machine never disagree.
 * @param plan the plan whose change leaves the plugin
 * @param outgoing the plugin the change leaves, or null when it leaves none
 */
export function releasePlugin(plan: Plan, outgoing: Outgoing | null): StepResult | null {
  if (outgoing === null) return null;
  const released = outgoing.release();
  if (!released.ok) throw new PluginCommandRefusalError(`${plan.leaves?.plugin.name} could not be released, so nothing was changed: ${released.detail}`);
  return released;
}

/**
 * Saves the change; when the save fails AFTER a release (the file changed since the readers looked, or could not be written), the plugin is put back and the refusal says so, so the file and the machine agree.
 * @param options what the save is made with
 * @param options.save writes the change, and answers what it saved
 * @param options.plan the plan whose change was saved
 * @param options.outgoing the plugin the change leaves, or null when it leaves none
 * @param options.released what the release took off the machine, or null when nothing was released
 */
export async function saveOrRestore({ save, plan, outgoing, released }: SaveOrRestoreInput): ReturnType<typeof saveEdit> {
  try {
    return await save();
  } catch (error) {
    if (!didRemoveSomething(released)) throw error;
    throw refusalAfterRelease(error, plan.leaves?.plugin.name, putBack(outgoing, released));
  }
}

/** The refusal of a save that failed with `error` after the plugin `name` was released: it says whether `back`, the putting back, worked. */
function refusalAfterRelease(error: unknown, name: string | undefined, back: StepResult): SettingsEditRefusalError {
  return new SettingsEditRefusalError(`${messageOf(error)}. ${name} had been released, so ${back.ok ? "it was put back" : "it could NOT be put back"}${back.detail === "" ? "" : `: ${back.detail}`}`);
}

/**
 * Puts the released plugin back, and says whether it could: a plugin without a `restore` has nothing to put back, and one that throws is a plugin that could not.
 * @param outgoing the plugin the change leaves, or null when it leaves none
 * @param released what the release took off the machine
 */
function putBack(outgoing: Outgoing | null, released: StepResult): StepResult {
  try {
    return outgoing?.restore?.(released) ?? { ok: true, detail: "" };
  } catch (error) {
    return { ok: false, detail: Error.isError(error) ? error.message : String(error) };
  }
}
