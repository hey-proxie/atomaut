/** A plan written to the host file through the Settings page's own path, with the listener and the person told what changed. */

import { homedir } from "node:os";

import { listenerWanted } from "../../../messaging/listen/listener-wanted.ts";
import type { ListenerWanted } from "../../../messaging/listen/listener-wanted.types.ts";
import { stateDirectoryOfHostFile } from "../../../ticket-mode/jobserver/ticket-state-directory.ts";
import { previewEdit, saveEdit } from "../../../ticket-mode/settings-view/settings-edit.ts";
import type { ChangeShown, EditFile } from "../../../ticket-mode/settings-view/settings-edit.types.ts";
import { SettingsEditRefusalError } from "../../../ticket-mode/settings-view/settings-edit/file-reading.ts";
import type { Consent, PlanWrite, PluginCliDependencies, Release, WriteOptions, Written } from "../cli.types.ts";
import type { Plan } from "../manage.types.ts";
import { PluginCommandRefusalError } from "../manage/refusal.ts";
import { didRemoveSomething, releasePlugin, saveOrRestore, withoutOwnTerminal } from "./leaving-plugin.ts";
import { loadOutgoing } from "./outgoing.ts";

/**
 * Writes a plan through the page's path, and says what changed. A refusal of the readers, of a release or of a dangerous key is thrown as a command refusal. `base` is the hash of the file as
 * the caller last read it (the Settings page's): a file that has changed since is refused, and nothing is released or written (A11-163). Answers when each change is in force, one sentence each,
 * and the file the save kept (null when the plan changed nothing, so nothing was saved).
 * @param plan the plan to write
 * @param dependencies the host file, catalog and output the command uses
 * @param options what the caller has confirmed and last read
 * @param options.confirmed the dangerous keys the caller confirmed by name
 * @param options.base the hash of the file as the caller last read it, when it has one
 */
export async function writePlan(plan: Plan, dependencies: PluginCliDependencies, options: WriteOptions): Promise<Written> {
  const { confirmed, base } = options;
  if (plan.changes.length === 0) {
    dependencies.log(plan.said);
    return { inForce: [], backup: null };
  }
  const outgoing = plan.leaves === undefined ? null : await (dependencies.outgoing ?? loadOutgoing)(plan.leaves.plugin, plan.leaves.settings, { stateDir: stateDirectoryOfHostFile(dependencies.hostPath, homedir()) });
  const wantedBefore = wantedListener(dependencies);
  const written = await writeThroughPage({ plan, outgoing, changes: withoutOwnTerminal(plan, outgoing) }, { confirmed, base }, dependencies);
  await followListener(wantedBefore, dependencies);
  return written;
}

const wantedListener = (dependencies: PluginCliDependencies): ListenerWanted => listenerWanted({ hostPath: dependencies.hostPath, home: homedir() });

/**
 * Starts the listener when the save just made turned messaging on (`before` is what was wanted until then), and stops it when it turned it off, through `dependencies`. A refusal is said with the service's own words: the settings stay saved.
 * @param before what the listener was wanted as before the save
 * @param dependencies the host file, catalog and output the command uses
 */
async function followListener(before: ListenerWanted, dependencies: PluginCliDependencies): Promise<void> {
  const after = wantedListener(dependencies);
  if (after === before || after === "unknown" || dependencies.switchListener === undefined) return;
  const want = after === "on" ? "start" : "stop";
  const done = await dependencies.switchListener(want);
  if (!done.ok) throw new PluginCommandRefusalError(`the settings are saved, but the listener did not ${want}: ${done.said}. Run \`atomaut ${want} listener\``);
}

/**
 * Releases, saves and says on `dependencies` what `write` changed under `consent`. A refusal of the page's path leaves as a command refusal.
 * Every write goes through the Settings page's own path: the change is spliced into the host file's text, so the person's `_` notes and layout stay, and the readers judge the text that would be written, so nothing they refuse is written.
 * @param write the plan's changes, with the plugin they leave
 * @param consent what the caller agreed to
 * @param dependencies the host file, catalog and output the command uses
 */
async function writeThroughPage(write: PlanWrite, consent: Consent, dependencies: PluginCliDependencies): Promise<Written> {
  try {
    return sayWritten(write, await releaseAndSave(write, consent, dependencies), dependencies);
  } catch (error) {
    throw commandRefusalOf(error);
  }
}

/** What a write that failed with `error` throws: a refusal of the page's path as a command refusal, and anything else as it is. */
function commandRefusalOf(error: unknown): unknown {
  if (!(error instanceof SettingsEditRefusalError)) return error;
  return new PluginCommandRefusalError(/needs a second confirmation/.test(error.message) ? `${error.message}. Run it again with --confirm to make the change` : error.message);
}

async function releaseAndSave({ plan, outgoing, changes }: PlanWrite, { confirmed, base }: Consent, dependencies: PluginCliDependencies): Promise<Release> {
  const options = { hostPath: dependencies.hostPath, projectPath: dependencies.projectPath, plugins: true } as const;
  const file: EditFile = plan.file ?? "host.json";
  const preview = await previewEdit(options, file, changes);
  refuseStale(preview.base, base);
  refuseUnconfirmed(preview.changes, confirmed);
  const released = releasePlugin(plan, outgoing);
  const save = () => saveEdit(options, file, { changes, answer: { base: preview.base, confirmed } });
  return { released, saved: await saveOrRestore({ save, plan, outgoing, released }) };
}

/** Refuses a file whose hash is `current` when the caller last read it as `seen`. */
function refuseStale(current: string, seen: string | undefined): void {
  if (seen !== undefined && seen !== current) throw new PluginCommandRefusalError("the file changed since you looked: read it again");
}

function sayWritten({ plan, changes }: PlanWrite, { released, saved }: Release, dependencies: PluginCliDependencies): Written {
  if (didRemoveSomething(released)) dependencies.log(released.detail);
  if (changes.length < plan.changes.length) dependencies.log(`dropped ${plan.ownTerminal?.key}, which named ${plan.leaves?.plugin.name}'s own address (${plan.ownTerminal?.address})`);
  dependencies.log(plan.said);
  for (const change of saved.changes) dependencies.log(`  ${change.key}: ${change.old} -> ${change.new}${change.changed ? "" : " (unchanged)"}`);
  const inForce = [...new Set(saved.changes.map((change) => change.inForce))];
  for (const sentence of inForce) dependencies.log(`  ${sentence}`);
  dependencies.log(`  the file before this change is ${saved.backup}`);
  return { inForce, backup: saved.backup };
}

/**
 * Refuses a change to a dangerous key that `--confirm` does not name, as `saveEdit` would, BEFORE anything is released: a write that is going to be refused must not take the board off the tailnet first.
 * @param shown the changes as the readers show them
 * @param confirmed the keys the caller confirmed by name
 */
function refuseUnconfirmed(shown: readonly ChangeShown[], confirmed: readonly string[]): void {
  const unconfirmed = shown.find(({ dangerous, changed, key }) => dangerous !== null && changed && !confirmed.includes(key));
  if (unconfirmed !== undefined) throw new SettingsEditRefusalError(`${unconfirmed.key} is dangerous and needs a second confirmation that names it. It can break this: ${unconfirmed.dangerous}`);
}
