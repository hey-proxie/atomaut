import type { Group } from "../config-schema/config-schema.ts";
import type { ChoicePart, File, Input, SchemaEntry } from "../config-schema/config-schema.types.ts";
import type { PluginState } from "../plugin-settings/plugins.ts";
import type { ContractRow } from "../plugin-settings/plugin-contract.ts";
import type { PluginLine } from "./plugin-and-connector-words.types.ts";
import type { PathExists } from "./index.types.ts";

/** One file's parsed object as the page reads it: its name, the object, and the message the reader refused it with. */
export type Section = Readonly<{ file: string; raw: Readonly<Record<string, unknown>> | null; refusal: string | null }>;

/** What the page's view is built from: the schema, each file's section, the notes, the choices, the queue, the plugins and the contract. */
export type ViewInput = Readonly<{
  entries: readonly SchemaEntry[];
  host: Section;
  tickets: Section;
  project: Section;
  /** Notes the page says plainly, not as errors: such as that the machine declares no project. */
  notes: readonly string[];
  choice: Readonly<{ saved: Readonly<Partial<Record<ChoicePart, string>>>; host: Readonly<{ writerModel?: string; writerEffort?: string }> }>;
  queue: Readonly<{ max: number; source: "queue.json" | "host.json" | "built-in default" }>;
  plugins: Readonly<{ readable: boolean; plugins: readonly PluginState[] }>;
  /** The contract rows of the plugins and host keys, one per mismatch. Returned in the view; drawing them is not this module's. */
  contract?: readonly ContractRow[];
  exists: PathExists;
  /** The keys only a plugin the host does not name declares (A11-447), such as a second tracker's: drawn as not in use. Absent is none. */
  otherPlugins?: ReadonlySet<string>;
}>;

/** The state a key's row is drawn in, always as words. */
export type State = "enabled" | "disabled" | "not set" | "default";

/** Where a key's value comes from. */
export type Source = "host.json" | "project.json" | "choice.json" | "queue.json" | "built-in default";

/** A row as the schema and the files make it, before `settingsPageOf` says which page it is drawn on. */
export type Unplaced = Readonly<{ key: string; file: File; group: Group; value: string; state: State; source: Source; explanation: string; breaks: string; depth: number; secret: boolean;
  input: Input | null; raw: string | null; editable: boolean; why: string | null; alias: string | null;
  /** What the key is when its file does not hold it, in the schema's words, or null for a key with no default; and, for a key the page changes, when a change is in force. */
  default: string | null; inForce: string | null;
  /** Whether the key matters to the host now: an old key matters only while it is set, and an App's field of a role that does not use an App only while the role uses one. The page hides the rest, and a search still finds them. */
  inUse: boolean;
  /** The row this one sits inside, for a key of a role (`identity.<role>`) or of the routing gh: the page nests it under that row. Null at the top of a section. */
  nest: string | null }>;

/** The three pages Settings is split into: which model and effort each kind of work runs on, how the workers run, and the machine they run on (A11-200). */
export type SettingsPage = "models" | "workers" | "machine";

/**
 * A row: what the key says in words, and, for a key the page may change, the kind of input that changes it (`input`) and its value as that input takes it (`raw`).
 * `editable` says the page changes the key in place; `why` says, for a key that is not, why not (null when it is editable). `alias` replaces the value text of
 * an old key that is set: where its new key is, and that `atomaut doctor --fix` moves it there. `page` is the page of the split the row is drawn on.
 */
export type Row = Unplaced & Readonly<{ page: SettingsPage }>;

/** The Settings page's view: its groups of rows, the refused files, the notes, the plugins, the contract and the words of the page. */
export type View = Readonly<{
  groups: readonly Readonly<{ group: Group; rows: readonly Row[] }>[];
  refusals: readonly Readonly<{ file: string; message: string }>[];
  notes: readonly string[];
  plugins: readonly PluginLine[];
  contract: readonly ContractRow[];
  words: readonly string[];
}>;

/** What the rows of a key are built from: the schema entry, the view's input and the parsed root. */
export type RowsOfKeyRequest = Readonly<{ entry: SchemaEntry; input: ViewInput; root: Readonly<Record<string, unknown>>; key: string }>;

/** What one row of a key is built from. */
export type RowOfKeyRequest = Readonly<{ entry: SchemaEntry; input: ViewInput; root: Readonly<Record<string, unknown>>; key: string; path: string[]; value: unknown; set: boolean; aliased: boolean; state: State; read: boolean }>;

/** What whether a key's parent is absent is read from. */
export type ParentAbsentRequest = Readonly<{ entry: SchemaEntry; input: ViewInput; root: Readonly<Record<string, unknown>>; path: string[] }>;

/** What a key's state is read from. */
export type StateRequest = Readonly<{ entry: SchemaEntry; value: unknown; set: boolean; aliased: boolean; parentAbsent: boolean }>;

/** What a key's source is read from. */
export type SourceRequest = Readonly<{ entry: SchemaEntry; set: boolean; aliased: boolean }>;

/** What a key's shown value is read from. */
export type ShownOfRequest = Readonly<{ entry: SchemaEntry; input: ViewInput; key: string; root: Readonly<Record<string, unknown>>; path: string[]; value: unknown; set: boolean; aliased: boolean; state: State }>;

/** What whether a key is read is read from. */
export type ReadOfRequest = Readonly<{ entry: SchemaEntry; input: ViewInput; set: boolean }>;

/** What whether a key is in use is read from. */
export type InUseRequest = Readonly<{ entry: SchemaEntry; input: ViewInput; key: string; root: Readonly<Record<string, unknown>>; read: boolean }>;

/** The parent entry of a list's items, with the list's key and items and the state of its parent. */
export type ElementRowsParent = Readonly<{ parent: SchemaEntry; key: string; items: readonly unknown[]; state: State }>;

/** What one item row of a list is built from. */
export type ElementRowRequest = Readonly<{ entry: SchemaEntry; key: string; items: readonly unknown[]; state: State; prefix: string }>;

/** The overrides a test gives the view's input: each file's object, or a file that was refused, and the rest of the input. */
export type Overrides = Omit<Partial<ViewInput>, "host" | "tickets" | "project"> & { host?: Record<string, unknown>; hostRefused?: boolean; tickets?: Record<string, unknown>; ticketsRefused?: boolean; project?: Record<string, unknown> };
