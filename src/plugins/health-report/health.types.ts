import type { SchemaEntry } from "../../ticket-mode/config-schema/config-schema.types.ts";
import type { Providers } from "../../ticket-mode/providers/providers.types.ts";
import type { BlockReport } from "../../ticket-mode/providers/setting-reads.types.ts";
import type { LoadResult } from "../activation/loader.types.ts";
import type { Concern } from "../concerns.ts";
import type { MessagingPlace, MessagingState } from "../management/view.types.ts";
import type { Catalog, CatalogPlugin } from "../manifest.types.ts";
import type { PluginCheck } from "../manifest/doctor.types.ts";

/**
 * A plugin that loaded and whose own checks fail stays enabled, with those checks on its row.
 * The state is shown in words and never by colour alone.
 */
export type HealthState = "enabled" | "disabled" | "not installed" | "failed";

/** What the controls of a row are called, in the order they are drawn. `configure` opens the plugin's own settings. */
export type ControlName = "install" | "enable" | "disable" | "uninstall" | "configure";

/** Why a plugin is failed and the one thing to do, in doctor's words, so the page's red row and `atomaut doctor` agree word for word. */
export type Failure = Readonly<{ why: string; fix: string }>;

/**
 * Where a secret the page takes is stored (A11-445): the file or Keychain service in the words a person reads (`the file ~/.config/agent-org/linear.key`), and the schema key a save also
 * points at it when the file names no place yet, or null.
 */
export type SecretField = Readonly<{ place: string; sets: string | null }>;

/**
 * The command that sets one secret setting of a plugin, filled from the setting's value, the setting it is for, and its write-only field, or null when the page does not take it.
 * A secret is never in an entry: only the command that sets it, and the place its field stores it, are.
 */
export type SecretCommand = Readonly<{ setting: string; command: string; field: SecretField | null }>;

/**
 * What a control does when asked: the sentence that confirms it first, when it needs one.
 * The controls are the CLI's plans, asked and not written, so a refused control carries the CLI's own sentence.
 */
export type Controls = Readonly<{
  /** The controls this row draws, each offered or, when `refused` names it, drawn off with the refusal's sentence beside it. A refused control that is not offered is its sentence alone. */
  offered: readonly ControlName[];
  refused: Readonly<Partial<Record<ControlName, string>>>;
  /** The sentence the page asks to be confirmed before it acts: Uninstall always, and an Install that replaces another plugin. */
  confirm: Readonly<Partial<Record<"install" | "uninstall", string>>>;
}>;

/** A setting the page asks for when it installs the plugin (HEY-239): its name, the value it suggests, and the manifest's explanation of it. */
export type InstallSetting = Readonly<{ setting: string; suggested: string; explanation: string }>;

export type PluginEntry = Readonly<{
  name: string;
  concern: Concern;
  /** atomaut's own release: a bundled or built-in plugin is built and versioned with it (Decision 3 of A11-157). */
  version: string;
  contract: string;
  /** `plugins/<name>`, or `core, until A11-xxx`. */
  where: string;
  description: string;
  state: HealthState;
  /** Whether a block of the host (or the project's `messaging` key) names the plugin. */
  installed: boolean;
  /** Whether the concern runs this plugin: it is named and not switched off. */
  enabled: boolean;
  checks: readonly PluginCheck[];
  failure: Failure | null;
  /** Why the plugin's checks have not been read yet (they did not finish once, and run again), in the sentence the page shows, or null. */
  unread: string | null;
  controls: Controls;
  /** `atomaut plugin install <name>`, with `--replace` over another plugin and a `--set` of each suggested value or placeholder, as `installCommandOf` says. */
  installCommand: string;
  /** The command for each secret the plugin takes. Empty for a plugin that needs none. */
  secrets: readonly SecretCommand[];
  /** What the page asks for in the install's dialog, in manifest order: one entry per `atInstall` setting, none for a plugin that asks for nothing. */
  installSettings: readonly InstallSetting[];
  /** The schema keys of the plugin's own settings (`tickets.providers.<block>.<name>`, with `<role>` for a map's name), which the page draws under Configure. */
  settingKeys: readonly string[];
}>;

/** What a concern shows when no plugin runs: the sentence, and the commands that add or enable one. */
export type Empty = Readonly<{ text: string; commands: readonly string[] }>;

export type ConcernEntry = Readonly<{
  concern: Concern;
  label: string;
  /** The file the concern is configured in: a block of the host file, or the project's `messaging` key. A change to it is checked against that file's `base`. */
  file: "host.json" | "project.json";
  required: boolean;
  /** The plugin that runs the concern, or null. */
  enabled: string | null;
  empty: Empty | null;
  plugins: readonly PluginEntry[];
}>;

export type PluginHealth = Readonly<{
  version: string;
  /** What the project's `messaging` key says, which doctor's messaging section words: the plugin it names and whether it is on, and none of its settings (the answer goes to the page). */
  messaging: MessagingState;
  /** Why the plugin the `messaging` key names could not be asked for its checks, when it names one the registry does not hold. */
  messagingFailure: Failure | null;
  concerns: readonly ConcernEntry[];
  /** Packages the registry refused, which name no concern: a red row each. */
  refused: readonly Readonly<{ plugin: string; failure: Failure }>[];
}>;

export type HealthInput = Readonly<{
  catalog: Catalog;
  providers: Providers;
  messaging: MessagingState;
  load: Pick<LoadResult, "loaded" | "unbuilt" | "refusals">;
  /** The checks each loaded (or unbuilt) plugin reported, by plugin name. */
  checks: Readonly<Record<string, readonly PluginCheck[]>>;
  /** Why the project's `messaging` key is not usable, when the plugin it names could not be asked for its checks (its words, with the fix). */
  messagingFailure: Failure | null;
  /** Why each plugin that is not read yet is not, by plugin name. */
  unread?: Readonly<Record<string, string>>;
  /** atomaut's release, as `vX.Y.Z`. */
  version: string;
  /** The machine's platform, which decides whether a Keychain secret is taken on the page (A11-445). This process's when left out. */
  platform?: string;
}>;

/** `commandOnly`: whether the page cannot give the plugin what its install needs, so it is installed from the CLI. */
export type Flags = Readonly<{ installed: boolean; enabled: boolean; commandOnly: boolean }>;

/** The controls of one plugin while they are drawn. */
export type Drawn = { offered: ControlName[]; refused: Partial<Record<ControlName, string>>; confirm: Partial<Record<"install" | "uninstall", string>> };

/** The machine's `platform` and the `place` its messaging keys are read at, which a secret field names. */
export type SecretHost = Readonly<{ platform: string; place: MessagingPlace }>;

/** What a plugin's install needs set up: the messaging place it reads, its secret commands, and whether a command alone installs it. */
export type InstallSetup = Readonly<{ place: MessagingPlace; secrets: readonly SecretCommand[]; commandOnly: boolean }>;

/** The plugin, setting, block report and host a secret field is found from. */
export type FieldOfInput = Readonly<{ plugin: CatalogPlugin; setting: string; report: BlockReport; host: SecretHost }>;

/** The schema entry of a secret that declares the command that sets it. */
export type SecretEntry = SchemaEntry & Readonly<{ setCommand: string }>;

/** A provider block as the offer tests read it: whether it is enabled. */
export type EnabledBlock = { enabled: boolean };

/** Whether a plugin's checks or load failed, whether it is enabled, and whether its block names it: what decides the state it is shown in. */
export type PluginStateFlags = { isFailed: boolean; isEnabled: boolean; isNamed: boolean };
