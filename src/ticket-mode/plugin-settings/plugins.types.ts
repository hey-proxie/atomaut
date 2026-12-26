import type { Contract, ContractRead, ContractRow, HostFacts } from "./plugin-contract.types.ts";

/** A plugin entry as Claude Code's install record keeps it: each field is still unchecked. */
export type Install = Readonly<{ scope?: unknown; projectPath?: unknown; installPath?: unknown }>;

/** One install of a plugin: `user` for every folder, or `project` for the one folder `projectPath` names. */
export type PluginInstall = Readonly<{ scope: "user" | "project"; projectPath: string | null }>;

/**
 * What the record says of one plugin for a session in one folder. `loads` is true when that session gets the plugin, false when it does not, and null
 * when this cannot tell (an entry of a shape this does not know). `why` is the sentence that names the fix when `loads` is false, else null.
 * `installPath` is the install's files, the one a session loads, when `loads` is true; else null.
 */
export type PluginState = Readonly<{ plugin: string; installs: readonly PluginInstall[]; loads: boolean | null; why: string | null; installPath: string | null }>;

/** Reads a file's text from a path. */
export type TextReader = (path: string) => string;

/** Tells whether a path exists. */
export type PathCheck = (path: string) => boolean;

/** How Claude Code's install record is read and checked: a test passes a reader, a path check and a record path in its place. */
export type RecordOptions = { read?: TextReader; exists?: PathCheck; record?: string };

/** The plugin states a session gets: whether the record could be read, and each plugin's state. */
export type PluginStates = Readonly<{ readable: boolean; plugins: PluginState[] }>;

/** The folder a session starts in, and the check that tells whether a path exists. */
export type FolderWhere = Readonly<{ folder: string; exists: PathCheck }>;

/** The options of the plugin problems: the record's reading, and the release and the command checks a test may replace. */
export type ProblemOptions = RecordOptions & Readonly<{
  /** The release of atomaut this runs, as `X.Y.Z`, or null when it is no release. Defaults to the checkout's release. */
  agentOrgVersion?: () => string | null;
  /** Whether a command is on the path. Defaults to the instance's own path. */
  onPath?: (command: string) => boolean;
}>;

/** A plugin the session loads that declares a contract: its entry in `tickets.plugins`, its name (which its skills are namespaced by), and the contract. */
export type PluginContract = Readonly<{ entry: string; name: string; contract: Contract }>;

/** What the Settings page and a run start both read of the plugins: each one's state, and the refusals and rows that stop a run. */
export type PluginProblems = Readonly<{
  states: PluginStates;
  /** The sentence for each plugin the session would not get, the same as `unreachablePlugins`. */
  unreachable: string[];
  /** The contract rows: one per mismatch, of each plugin the session gets with a contract, each row said once. */
  rows: ContractRow[];
  /** The contracts the session's loading plugins declare, as read, so a check can say which plugin provides a skill without reading the files again (A11-139). */
  contracts: PluginContract[];
}>;

/** What the session needs for its plugin problems: the plugins it wants, its folder and the host's facts. */
export type ProblemRequest = Readonly<{ wanted: readonly string[]; folder: string; host: HostFacts }>;

/** A plugin's name and what reading its contract gave. */
export type InstalledRead = Readonly<{ entry: string; read: ContractRead }>;
