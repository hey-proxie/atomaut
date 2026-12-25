/**
 * Types of `host-file-paths.ts`: what the host file's paths are rewritten from.
 * @module
 */
import type { FolderPaths } from "../migration/folder-move.types.ts";

/** What the host file's paths are rewritten from: where it is, the folders that moved, and the person's home, which `~/` stands for. */
export type HostFileMove = Readonly<{ hostPath: string; folders: readonly FolderPaths[]; home: string }>;

/** One rewrite: the pattern a moved folder's path is found by, and the text it becomes. */
export type PathRename = Readonly<{ path: RegExp; next: string }>;
