import { useRef, useState } from "react";

import type { Answer } from "../api/answer.types.ts";
import type { Client } from "../api/client.ts";
import type { EditFile, PluginActionDone, PluginsAnswer, SecretDone } from "../api/types.ts";
import { dangerousIn, inForceOfSaved, isConflict, nameOf } from "../settings/settings-model.ts";
import { switchHeading, uninstallHeading } from "./plugins-model.ts";
import type { Concern, Plugin } from "./plugins-model.types.ts";
import type { FailedAnswer } from "./PluginsRead.types.ts";
import type { ActArguments, ChangeRun, Changes, ChangeState, Confirmation, Dependencies, Given, GivenRequest, Inputs, Notice, Pending, PluginAction, RequestArguments, SaveChangeArguments, SecretStoreArguments, SettingsChangeArguments } from "./use-changes.types.ts";

const CONFIRMED: Confirmation = { confirmed: true };
const NOT_CONFIRMED: Confirmation = {};

/**
 * Whether an action makes another plugin of a concern with a choice the active one: an install, which replaces the one that was. An enable puts back the plugin the block names, which is no switch.
 * @param action the action being taken
 * @param concern the concern the plugin is for
 */
const doesSwitchPlugin = (action: PluginAction, concern: Concern): boolean => action === "install" && concern.plugins.length > 1;

/**
 * The page's changes, over the backend as it is: an atomaut plugin's action (`POST /api/plugins/action`, the plans of `atomaut plugin`) and a key of the host file (`/api/settings/preview` and
 * `/save`, for the Claude plugins). Both end in the same banner, and both read the plugins again, which also updates the badge. A confirmation is the backend's sentence in a dialog; Cancel sends nothing.
 * After a change the page's `base` is still the file as it was before it, until another answer has come. A change that waits for a yes reads nothing.
 * @param inputs what the page gives the hook
 * @param inputs.client the client the changes are sent with
 * @param inputs.read the function that reads the plugins again
 * @param inputs.held the plugins as the page holds them, and the state of their read
 * @param inputs.started called as a change starts
 */
export function useChanges({ client, read, held, started }: Inputs): Changes {
  const state = useChangeState(held.answer);
  const dependencies = { client, read, started, state };
  return {
    notice: state.notice, switched: state.switched, pending: state.pending, busy: state.busy || (state.after !== null && state.after === held.answer && held.state === "ready"),
    act: (action, plugin, { concern, answer }) => startAction(dependencies, { action, plugin, concern, answer }),
    storeSecret: (plugin, concern, { setting, value, answer }) => startSecretStore(dependencies, { plugin, concern, setting, value, answer }),
    change: (changes, said, base) => startSettingsChange(dependencies, { changes, said, base }),
    clear: () => state.setNotice(null), cancel: () => state.setPending(null),
    confirm: (given) => confirmPending(dependencies, given),
  };
}


function useChangeState(answer: PluginsAnswer | null): ChangeState {
  const [notice, setNotice] = useState<Notice | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [switched, setSwitched] = useState<Changes["switched"]>(null);
  const [busy, setBusy] = useState(false);
  const [after, setAfter] = useState<PluginsAnswer | null>(null);
  const latest = useRef(answer);
  latest.current = answer;
  return { notice, setNotice, pending, setPending, switched, setSwitched, busy, setBusy, after, setAfter, latest };
}

function startAction(dependencies: Dependencies, { action, plugin, concern, answer }: ActArguments): void {
  const fields = action === "install" ? plugin.installSettings : [];
  const sentence = action === "install" || action === "uninstall" ? plugin.controls.confirm[action] : undefined;
  if (sentence === undefined && fields.length === 0) {
    void runChange(dependencies, requestOf(dependencies, { action, plugin, concern, answer, confirmation: NOT_CONFIRMED }));
    return;
  }
  dependencies.state.setNotice(null);
  dependencies.state.setPending({ ...dialogOf(action, plugin, concern), file: concern.file, fields, go: requestOf(dependencies, { action, plugin, concern, answer, confirmation: CONFIRMED }) });
}

function requestOf(dependencies: Dependencies, { action, plugin, concern, answer, confirmation }: RequestArguments): GivenRequest {
  return async (given: Given = {}): Promise<Notice> => {
    const settings = action === "install" && plugin.installSettings.length > 0 ? { settings: given } : {};
    const done = noticeOf(await dependencies.client.pluginAction({ action, name: plugin.name, base: answer.bases[concern.file] ?? "", ...confirmation, ...settings }), concern.file);
    if (done.kind === "applied" && doesSwitchPlugin(action, concern)) dependencies.state.setSwitched({ concern: concern.concern, name: plugin.name });
    return done;
  };
}

async function runChange(dependencies: Dependencies, go: ChangeRun): Promise<void> {
  dependencies.state.setBusy(true);
  dependencies.state.setNotice(null);
  dependencies.state.setSwitched(null);
  dependencies.started();
  const done = await go();
  dependencies.state.setBusy(false);
  dependencies.state.setNotice(done);
  if (done === null) return;
  dependencies.state.setAfter(dependencies.state.latest.current);
  dependencies.read();
}

function startSecretStore(dependencies: Dependencies, { plugin, concern, setting, value, answer }: SecretStoreArguments): void {
  void runChange(dependencies, async () => storedNotice(await dependencies.client.pluginSecret({ name: plugin.name, setting, value, base: answer.bases[concern.file] ?? "" }), plugin.name, concern.file));
}

function startSettingsChange(dependencies: Dependencies, { changes, said, base }: SettingsChangeArguments): void {
  void runChange(dependencies, () => previewChange(dependencies, { changes, said, base }));
}

async function previewChange(dependencies: Dependencies, { changes, said, base }: SettingsChangeArguments): Promise<Notice | null> {
  const file: EditFile = "host.json";
  const preview = await dependencies.client.previewSettings(file, changes);
  if (!preview.ok) return failure(preview);
  if (base !== undefined && preview.data.base !== base) return { kind: "conflict" } as const;
  const dangerous = preview.data.changes.filter((entry) => entry.dangerous !== null && entry.changed);
  if (dangerous.length === 0) return saveChange(dependencies.client, { file, changes, said, preview: preview.data });
  const sentence = dangerous.map((entry) => entry.dangerous).join(" ");
  dependencies.state.setPending({ heading: `Change ${dangerous.map((entry) => entry.key).join(", ")}?`, sentence, confirm: "Change", file, fields: [], go: () => saveChange(dependencies.client, { file, changes, said, preview: preview.data }) });
  return null;
}

function confirmPending(dependencies: Dependencies, given: Given): void {
  const { pending } = dependencies.state;
  if (pending === null) return;
  dependencies.state.setPending(null);
  void runChange(dependencies, () => pending.go(given));
}

async function saveChange(client: Client, { file, changes, said, preview }: SaveChangeArguments): Promise<Notice> {
  const saved = await client.saveSettings({ file, changes, base: preview.base, confirmed: dangerousIn(preview) });
  if (!saved.ok) return failure(saved);
  return { kind: "applied", said, inForce: inForceOfSaved(saved.data), backup: nameOf(saved.data.backup), file };
}

/**
 * The words of the dialog `action` on `plugin` of `concern` asks first: an uninstall, a switch (an install that replaces a plugin, with the backend's sentence), or an install that replaces nothing and asks for its
 * files (HEY-239: nothing is switched, so it says "Install").
 */
function dialogOf(action: PluginAction, plugin: Plugin, concern: Concern): Pick<Pending, "heading" | "sentence" | "confirm"> {
  const sentence = action === "install" || action === "uninstall" ? plugin.controls.confirm[action] : undefined;
  if (action === "uninstall") return { heading: uninstallHeading(plugin), sentence: sentence ?? "", confirm: "Uninstall" };
  if (sentence === undefined) return { heading: `Install ${plugin.name}?`, sentence: `Install ${plugin.name}? It becomes the ${concern.label}.`, confirm: "Install" };
  return { heading: switchHeading(concern), sentence, confirm: "Switch" };
}

/**
 * What a refused answer comes to: the file changed since the page looked, a refusal with the server's sentence, or, when no answer came at all, only what the browser said, since nothing was refused.
 * @param answer the refused answer; a status of 0 means no answer came at all
 */
function failure(answer: FailedAnswer): Notice {
  if (answer.status === 0) return { kind: "failed", sentence: answer.refusal };
  return isConflict(answer.refusal) ? { kind: "conflict" } : { kind: "refused", sentence: answer.refusal };
}

/**
 * What a stored secret comes to: where it went and what the plugin's check found, or the refusal.
 * @param answer the server's answer to the store
 * @param plugin the name of the plugin the secret is for
 * @param file the file the secret went to
 */
function storedNotice(answer: Answer<SecretDone>, plugin: string, file: EditFile): Notice {
  if (!answer.ok) return failure(answer);
  const { said, inForce, backup, checks, unread } = answer.data;
  return { kind: "applied", said, inForce, backup: backup === null ? null : nameOf(backup), file, checks: { plugin, rows: checks, unread } };
}

function noticeOf(answer: Answer<PluginActionDone>, file: EditFile): Notice {
  if (!answer.ok) return failure(answer);
  const { said, inForce, backup } = answer.data;
  return { kind: "applied", said, inForce, backup: backup === null ? null : nameOf(backup), file };
}
