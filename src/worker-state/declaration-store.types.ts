/**
 * The types of the declaration store: what a directory listing is, what the declarations on disk are, and the arguments of reading one file.
 */
import type { Unreadable } from "../lib/unreadable.types.ts";
import type { Declaration } from "./index.types.ts";

/** A directory as it reads: its entry names, that it is absent, or why it cannot be listed. */
export type ListedDirectory = Unreadable | { names: string[] } | { absent: true };

/** Every declaration on disk, by session, and the file names that could not be read as a declaration. */
export type DeclarationsOnDisk = { byClaimant: Map<string, Declaration>; unreadable: string[] };

/** The arguments of reading one declaration file: the directory, the file's name, and the two collections it fills. */
export type DeclarationFileArguments = { directory: string; name: string; byClaimant: Map<string, Declaration>; unreadable: string[] };
