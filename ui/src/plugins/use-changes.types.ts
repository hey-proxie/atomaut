import type { Dispatch, SetStateAction } from "react";

import type { Client } from "../api/client.ts";
import type { Change, EditFile, PluginsAnswer, SecretDone, SettingsPreview } from "../api/types.ts";
import type { PollState } from "../api/use-poll.types.ts";
import type { Concern, Plugin } from "./plugins-model.types.ts";
/** What a stored secret's own check found (A11-445): the plugin and its rows, or null rows when the plugin is not enabled, so none ran. */
export type SecretChecks = Readonly<{ plugin: string; rows: SecretDone["checks"]; unread: SecretDone["unread"] }>;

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

/** One setting an install asks for before it runs: its name and the words it is drawn with. */
export type InstallSetting = Plugin["installSettings"][number];

/** The page's changes: the banner's notice, the switch, the pending confirmation, whether a change is busy, and the actions that make changes. */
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

/** An action a plugin takes: install, enable, disable or uninstall. */
export type PluginAction = "install" | "enable" | "disable" | "uninstall";

/** What a request adds when the person has said yes to the backend's sentence, and what it adds when no sentence was asked. */
export type Confirmation = Readonly<{ confirmed?: true }>;

/** The inputs of the changes hook: the client, the read, the plugins the page holds, and what starts a change. */
export type Inputs = Readonly<{
  client: Client;
  read: () => void;
  /** The plugins as the page holds them, and the state of their read: a change is over when a read after it has answered. */
  held: Readonly<{ answer: PluginsAnswer | null; state: PollState }>;
  /** Called as a change starts, so the banner of the Settings flow's last save is not left beside it. */
  started: () => void;
}>;

/** What the changes hook keeps between renders: the notice, the switch, the pending change, the busy flag and the latest answer. */
export type ChangeState = Readonly<{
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

/** What the change functions are given: the client, the read, the start, and the change state. */
export type Dependencies = Readonly<{ client: Client; read: () => void; started: () => void; state: ChangeState }>;

/** The inputs of one plugin action: the action, the plugin and its concern, and the answer it was made on. */
export type ActArguments = Readonly<{ action: PluginAction; plugin: Plugin; concern: Concern; answer: PluginsAnswer }>;

/** The inputs of storing a secret the person typed on the page. */
export type SecretStoreArguments = Readonly<{ plugin: Plugin; concern: Concern; setting: string; value: string; answer: PluginsAnswer }>;

/** The inputs of a change to the host file: the keys it sets, what it says, and the file as the page last read it. */
export type SettingsChangeArguments = Readonly<{ changes: readonly Change[]; said: string; base: string | undefined }>;

/** The inputs of saving a host file change that the preview has checked. */
export type SaveChangeArguments = Readonly<{ file: EditFile; changes: readonly Change[]; said: string; preview: SettingsPreview }>;

/** The inputs of a request for one plugin action, with whether the person has said yes to its sentence. */
export type RequestArguments = ActArguments & Readonly<{ confirmation: Confirmation }>;

/** A request that is given what the dialog's inputs held, and settles with the notice it makes. */
export type GivenRequest = (given?: Given) => Promise<Notice>;

/** A change that runs once and settles with its notice, or null when it was not made. */
export type ChangeRun = () => Promise<Notice | null>;
