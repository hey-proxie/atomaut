import type { Group } from "./config-schema.ts";

/** The file a key is kept in: the host file, the project's declaration or the choice file. */
export type File = "host.json" | "project.json" | "choice.json";

/** How the page reads a value to send: text, a number, true or false, or a JSON value (a list or an object). */
export type Input = "text" | "number" | "boolean" | "json";
/**
 * When a saved value is read: `now` each time it is used, `board` when ticket:serve and ticket:ui start, `unit` when the named units are rendered (so a reinstall and a restart), and `none` when a running queue does not read it (tickets.max, once the queue file holds its own max).
 */
export type Applies = "now" | "board" | "unit" | "none";
/**
 * Whether a save may change the entry, and how. `unit` names the units a change is in force after; `note` says what else applies. A key whose only reader does not refuse a bad value is shown, not changed. Each editable entry needs `applies`, and config-schema.test.ts pins the set of dangerous keys.
 */
export type Edit =
  | Readonly<{ editable: true; input: Input; applies: Applies; unit?: string; note?: string; dangerous?: string }>
  | Readonly<{ editable: false; why: string }>;

/** The reviewer block of a host file as the fallback reader sees it: the model it falls back to. */
export type ReviewerFallbackBlock = Readonly<{ fallbackModel: string }>;

/** A reader the schema test runs, which may read the parsed files it is given. */
export type ReaderRun = () => void;

/** The editable form of an entry's edit: the one whose `editable` is true. */
export type EditableEdit = Extract<Edit, { editable: true }>;

/** What a key with no value in its file means: `off` for a switch that is off, `default` when the built-in default applies, `unset` when nothing applies and the feature it names is not on. */
export type Absent = "off" | "default" | "unset";

/** One key of a file: its group, type, default, and what it does, changes and breaks when it is wrong. */
export type SchemaEntry = Readonly<{
  key: string;
  file: File;
  group: Group;
  /** The type, in words: what a value may be. */
  type: string;
  absent: Absent;
  /** The built-in default's value, in words, when `absent` is `default`; else null. */
  default: string | null;
  /** A key that turns something on or off: its value of `false` is off. */
  switch?: true;
  /** A key that names a file of secret content: the page shows its path and whether the file exists, never its contents. */
  secret?: "path" | "keychain";
  /** The exact command that sets a `secret` entry's value (A11-163), shown with a copy button: `{value}` is the setting's value, `{value|fallback}` takes `fallback` when the file holds none. Each secret entry needs one. */
  setCommand?: string;
  /**
   * A `secret` entry the Plugins page may also take in a write-only field (A11-445): `token` is one line, such as an API key, which the instance stores where the setting points (a mode-600
   * file, or the macOS Keychain) and never shows again. An entry without it is set only by its command.
   */
  enter?: "token";
  /** At install. `atInstall`: the value the Plugins page's dialog suggests (HEY-239), a file's path, never a secret. `placeholder`: the `<…>` words the printed command holds for a value only the person can write (HEY-268). */
  atInstall?: string;
  placeholder?: string;
  /** Further paths this key covers, for a key that takes one of several shapes: the drift test accepts each shape's keys. */
  also?: readonly string[];
  explanation: string;
  /** What goes wrong when the value is wrong. */
  breaks: string;
  edit: Edit;
  /**
   * The new key an old key still stands for (A11-144): the entry's readers read the old key as an alias, which `doctor --fix` moves to this key, and the
   * entry is not editable, so a save changes the new key.
   */
  aliasOf?: string;
}>;

/** The keys of the new-run, planning and ticket-writer choices, which the page's controls change and `choice.json` keeps. */
export type ChoicePart = "model" | "effort" | "planModel" | "planEffort" | "writerModel" | "writerEffort";

/** The reviewer block of a host file as the engine fallback reader sees it: the engine it falls back to. */
export type ReviewerFallbackEngineBlock = { fallbackEngine: string };
