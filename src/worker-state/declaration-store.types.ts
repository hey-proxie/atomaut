/**
 * The types of the declaration store: what a directory listing is, what the declarations on disk are, and the arguments of reading one file.
 */
import type { Declaration } from "./index.types.ts";

/** A directory as it reads: its entry names, or that it is absent. */
export type ListedDirectory = { names: string[] } | { absent: true } | null;

/** Every declaration on disk, by session, and the file names that could not be read as a declaration. */
export type DeclarationsOnDisk = { byClaimant: Map<string, Declaration>; unreadable: string[] };

/** The arguments of reading one declaration file: the directory, the file's name, and the two collections it fills. */
export type DeclarationFileArguments = { directory: string; name: string; byClaimant: Map<string, Declaration>; unreadable: string[] };
