import type { FolderPaths } from "./folder-move.types.ts";

/** Where a line for the person goes. */
export type Warn = (line: string) => void;

/** A folder to move, and what is known of an old one that stands beside the new one. */
export type MovableFolder = FolderPaths & Readonly<{
  /** What the folder is called in a warning, such as `tool home`. */
  what: string;
  /** Whether `directory` holds only what a process with an old path wrote after the move, so it is set aside. */
  isLeftover: (directory: string) => boolean;
  /** Whether `directory` is known to be written by an outside process, so it is left where it is without a word. */
  isWrittenOutside: (directory: string) => boolean;
  /** Where what is set aside from the old path goes; without it, a name of its own inside the new one, which must then be a folder. */
  asideIn?: () => string;
}>;
