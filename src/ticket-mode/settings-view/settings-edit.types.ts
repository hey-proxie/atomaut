import type { Applies } from "../config-schema/config-schema.types.ts";
import type { Edit as JsonEdit } from "./json-edit.types.ts";

/** The files a save may change: the machine's host file and the primary project's declaration. */
export type EditFile = "host.json" | "project.json";

/** One change to a key the schema describes: its value, or its removal, which returns the key to what its schema says it is when absent. */
export type Change = Readonly<{ key: string; value: unknown }> | Readonly<{ key: string; remove: true }>;

/** The file operations a save makes. The default is `node:fs`; a test gives one that fails a step, or counts the reads of a key file. */
export type FileSystem = Readonly<{
  readFile: (path: string) => string;
  writeFile: (path: string, text: string, mode: number) => void;
  fsync: (path: string) => void;
  copyFile: (from: string, to: string) => void;
  chmod: (path: string, mode: number) => void;
  rename: (from: string, to: string) => void;
  remove: (path: string) => void;
  exists: (path: string) => boolean;
  mode: (path: string) => number;
  realpath: (path: string) => string;
}>;

/** The file locations and the file operations a settings edit is given. */
export type EditOptions = Readonly<{
  /** The host file `ATOMAUT_HOST` names. */
  hostPath: string;
  /** The project's declaration, when it is not the primary's (a test's). */
  projectPath?: string;
  /** The queue file, which says whether it holds its own number of workers (`tickets.max`'s `applies`). */
  queuePath?: string;
  /**
   * `atomaut plugin`'s writes (A11-158): the page leaves a plugin's block, its `provider` and its `enabled` read-only (choosing and switching a plugin may need secrets, so
   * it goes through the CLI or onboard), and a plugin's own settings that are objects or lists. This lets the one caller that is allowed write them, and no other key.
   */
  plugins?: true;
  fs?: FileSystem;
}>;

/** A change as the page shows it: the key, what it was and what it becomes, in words, and when it is in force. */
export type ChangeShown = Readonly<{ key: string; old: string; new: string; changed: boolean; applies: Applies; inForce: string; dangerous: string | null }>;

/** What a save would change, as the page shows it before it asks to confirm: the file, its base, the changes and the note for project.json. */
export type Preview = Readonly<{ file: EditFile; base: string; changes: readonly ChangeShown[]; note: string | null }>;

/** A file to change: its real path and its text. */
export type Located = Readonly<{ path: string; text: string }>;

/** What a plan is made from: the file locations, the file to change, the changes to make and the file operations. */
export type PlanRequest = Readonly<{ options: EditOptions; file: EditFile; changes: readonly Change[]; fs: FileSystem }>;

/** The changes a save makes, and the answer the page gave to them: the file's base and the dangerous keys it confirmed. */
export type SaveRequest = Readonly<{ changes: readonly Change[]; answer: Readonly<{ base: string; confirmed?: readonly string[] }> }>;

/** What a save made: the file, the changes it shows, the backup's path and the note for project.json. */
export type SaveResult = Readonly<{ file: EditFile; changes: readonly ChangeShown[]; backup: string; note: string | null }>;

/** The edits a doctor repair asks for, of the project's declaration as it reads now. */
export type DeclarationEdits = (project: Readonly<Record<string, unknown>>) => readonly JsonEdit[];

/** What a restore made: the file and the changes it shows. */
export type RestoreResult = Readonly<{ file: EditFile; changes: readonly ChangeShown[] }>;

/** What checking a backup is given: the file locations, the file, the file operations and the file as it is now. */
export type CheckedBackupRequest = Readonly<{ options: EditOptions; file: EditFile; fs: FileSystem; current: Located }>;

/** What a test's setup is given: the function that gives the host file's text for the folder. */
export type SetupOptions = Readonly<{ host?: (directory: string) => string }>;

/** What a test's file system is given: the list each path read is added to, and the file system calls to replace. */
export type SeamOverrides = Readonly<{ reads?: string[]; fail?: Partial<FileSystem> }>;
