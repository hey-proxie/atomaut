import { useRef, useState, type Dispatch, type SetStateAction } from "react";
import type { Answer } from "../api/answer.types.ts";
import type { Client } from "../api/client.ts";
import type { PollState } from "../api/use-poll.types.ts";
import type { Change, EditFile, PluginActionDone, PluginsAnswer, SecretDone, SettingsPreview } from "../api/types.ts";
import { dangerousIn, inForceOfSaved, isConflict, nameOf } from "../settings/settings-model.ts";
import { switchHeading, uninstallHeading, type Concern, type Plugin } from "./plugins-model.ts";

/** What a stored secret's own check found (A11-445): the plugin and its rows, or null rows when the plugin is not enabled, so none ran. */
export type SecretChecks = Readonly<{ plugin: string; rows: SecretDone["checks"] }>;

/**
 * What the last change came to, which the page says in a banner above its tabs until the next one. `applied` carries the words the backend gave and the file it kept, and, for a stored
 * secret, what the plugin's check found.
 */
export type Notice =
  | Readonly<{ kind: "applied"; said: string; inForce: readonly string[]; backup: string | null; file: EditFile; checks?: SecretChecks }>
  | Readonly<{ kind: "refused"; sentence: string }>
  | Readonly<{ kind: "conflict" }>
  | Readonly<{ kind: "failed"; sentence: string }>;

/** What the dialog's inputs held when the person said yes, by setting name, trimmed. */
export type Given = Readonly<Record<string, string>>;

/**
 * A change waiting for the person's yes: the dialog's heading, the sentence, the file it would change, and what the yes does. `fields` is what an install asks first (one input each, filled with
 * its suggestion, HEY-239), and `go` is given what they held.
 */
export type Pending = Readonly<{ heading: string; sentence: string; confirm: string; file: EditFile; fields: readonly InstallSetting[]; go: (given: Given) => Promise<Notice | null> }>;

type InstallSetting = Plugin["installSettings"][number];

export type Changes = Readonly<{
  notice: Notice | null;
  /** The plugin the last switch made active, with the concern it is for: the card says what that switch ran and that it needs a restart. */
  switched: Readonly<{ concern: Concern["concern"]; name: string }> | null;
  pending: Pending | null;
  /** True while a change is being made, and until the plugins read after it have answered: the page then holds the file as it is, and not as it was. */
  busy: boolean;
  /** Does what the plugin's plan says, asking first where the backend's controls name a sentence to confirm. `answer` is the plugins read the page holds. */
  act: (action: PluginAction, plugin: Plugin, { concern, answer }: Readonly<{ concern: Concern; answer: PluginsAnswer }>) => void;
  /** Stores a secret typed on the page (A11-445). The value goes in this one request and is kept nowhere on the page. `answer` is the plugins read the page holds. */
  storeSecret: (plugin: Plugin, concern: Concern, { setting, value, answer }: Readonly<{ setting: string; value: string; answer: PluginsAnswer }>) => void;
  /** Previews a change to the host file, asks first when it names a dangerous key, and saves it. `base` is the file as the page last read it: a file that has changed since is the conflict. The change is made of the list as the page read it, so a file that has changed since would lose what changed in it. */
  change: (changes: readonly Change[], said: string, base: string | undefined) => void;
  confirm: (given: Given) => void;
  cancel: () => void;
  clear: () => void;
}>;

export type PluginAction = "install" | "enable" | "disable" | "uninstall";

/** What a request adds when the person has said yes to the backend's sentence, and what it adds when no sentence was asked. */
type Confirmation = Readonly<{ confirmed?: true }>;
const CONFIRMED: Confirmation = { confirmed: true };
const NOT_CONFIRMED: Confirmation = {};

/**
 * Whether an action makes another plugin of a concern with a choice the active one: an install, which replaces the one that was. An enable puts back the plugin the block names, which is no switch.
 * @param action the action being taken
 * @param concern the concern the plugin is for
 */
const switchesPlugin = (action: PluginAction, concern: Concern): boolean => action === "install" && concern.plugins.length > 1;

type Inputs = Readonly<{
  client: Client;
  read: () => void;
  /** The plugins as the page holds them, and the state of their read: a change is over when a read after it has answered. */
  held: Readonly<{ answer: PluginsAnswer | null; state: PollState }>;
  /** Called as a change starts, so the banner of the Settings flow's last save is not left beside it. */
  started: () => void;
}>;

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
  const deps = { client, read, started, state };
  return {
    notice: state.notice, switched: state.switched, pending: state.pending, busy: state.busy || (state.after !== null && state.after === held.answer && held.state === "ready"),
    act: (action, plugin, { concern, answer }) => startAction(deps, { action, plugin, concern, answer }),
    storeSecret: (plugin, concern, { setting, value, answer }) => startSecretStore(deps, { plugin, concern, setting, value, answer }),
    change: (changes, said, base) => startSettingsChange(deps, { changes, said, base }),
    clear: () => state.setNotice(null), cancel: () => state.setPending(null),
    confirm: (given) => confirmPending(deps, given),
  };
}

type ChangeState = Readonly<{
  notice: Notice | null;
  setNotice: Dispatch<SetStateAction<Notice | null>>;
  pending: Pending | null;
  setPending: Dispatch<SetStateAction<Pending | null>>;
  switched: Changes["switched"];
  setSwitched: Dispatch<SetStateAction<Changes["switched"]>>;
  busy: boolean;
  setBusy: Dispatch<SetStateAction<boolean>>;
  after: PluginsAnswer | null;
  setAfter: Dispatch<SetStateAction<PluginsAnswer | null>>;
  latest: { current: PluginsAnswer | null };
}>;

type Deps = Readonly<{ client: Client; read: () => void; started: () => void; state: ChangeState }>;

type ActArgs = Readonly<{ action: PluginAction; plugin: Plugin; concern: Concern; answer: PluginsAnswer }>;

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

function startAction(deps: Deps, { action, plugin, concern, answer }: ActArgs): void {
  const fields = action === "install" ? plugin.installSettings : [];
  const sentence = action === "install" || action === "uninstall" ? plugin.controls.confirm[action] : undefined;
  if (sentence === undefined && fields.length === 0) {
    void runChange(deps, requestOf(deps, { action, plugin, concern, answer, confirmation: NOT_CONFIRMED }));
    return;
  }
  deps.state.setNotice(null);
  deps.state.setPending({ ...dialogOf(action, plugin, concern), file: concern.file, fields, go: requestOf(deps, { action, plugin, concern, answer, confirmation: CONFIRMED }) });
}

function requestOf(deps: Deps, { action, plugin, concern, answer, confirmation }: ActArgs & Readonly<{ confirmation: Confirmation }>): (given?: Given) => Promise<Notice> {
  return async (given: Given = {}): Promise<Notice> => {
    const settings = action === "install" && plugin.installSettings.length > 0 ? { settings: given } : {};
    const done = noticeOf(await deps.client.pluginAction({ action, name: plugin.name, base: answer.bases[concern.file] ?? "", ...confirmation, ...settings }), concern.file);
    if (done.kind === "applied" && switchesPlugin(action, concern)) deps.state.setSwitched({ concern: concern.concern, name: plugin.name });
    return done;
  };
}

async function runChange(deps: Deps, go: () => Promise<Notice | null>): Promise<void> {
  deps.state.setBusy(true);
  deps.state.setNotice(null);
  deps.state.setSwitched(null);
  deps.started();
  const done = await go();
  deps.state.setBusy(false);
  deps.state.setNotice(done);
  if (done === null) return;
  deps.state.setAfter(deps.state.latest.current);
  deps.read();
}

function startSecretStore(deps: Deps, { plugin, concern, setting, value, answer }: Readonly<{ plugin: Plugin; concern: Concern; setting: string; value: string; answer: PluginsAnswer }>): void {
  void runChange(deps, async () => storedNotice(await deps.client.pluginSecret({ name: plugin.name, setting, value, base: answer.bases[concern.file] ?? "" }), plugin.name, concern.file));
}

function startSettingsChange(deps: Deps, { changes, said, base }: Readonly<{ changes: readonly Change[]; said: string; base: string | undefined }>): void {
  void runChange(deps, () => previewChange(deps, { changes, said, base }));
}

async function previewChange(deps: Deps, { changes, said, base }: Readonly<{ changes: readonly Change[]; said: string; base: string | undefined }>): Promise<Notice | null> {
  const file: EditFile = "host.json";
  const preview = await deps.client.previewSettings(file, changes);
  if (!preview.ok) return failure(preview);
  if (base !== undefined && preview.data.base !== base) return { kind: "conflict" } as const;
  const dangerous = preview.data.changes.filter((entry) => entry.dangerous !== null && entry.changed);
  if (dangerous.length === 0) return saveChange(deps.client, { file, changes, said, preview: preview.data });
  const sentence = dangerous.map((entry) => entry.dangerous).join(" ");
  deps.state.setPending({ heading: `Change ${dangerous.map((entry) => entry.key).join(", ")}?`, sentence, confirm: "Change", file, fields: [], go: () => saveChange(deps.client, { file, changes, said, preview: preview.data }) });
  return null;
}

function confirmPending(deps: Deps, given: Given): void {
  const { pending } = deps.state;
  if (pending === null) return;
  deps.state.setPending(null);
  void runChange(deps, () => pending.go(given));
}

async function saveChange(client: Client, { file, changes, said, preview }: Readonly<{ file: EditFile; changes: readonly Change[]; said: string; preview: SettingsPreview }>): Promise<Notice> {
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
function failure(answer: Extract<Answer<unknown>, { ok: false }>): Notice {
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
  const { said, inForce, backup, checks } = answer.data;
  return { kind: "applied", said, inForce, backup: backup === null ? null : nameOf(backup), file, checks: { plugin, rows: checks } };
}

function noticeOf(answer: Answer<PluginActionDone>, file: EditFile): Notice {
  if (!answer.ok) return failure(answer);
  const { said, inForce, backup } = answer.data;
  return { kind: "applied", said, inForce, backup: backup === null ? null : nameOf(backup), file };
}
