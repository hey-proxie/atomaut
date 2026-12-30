import type { DirectoryStream } from "../legacy-temporary.types.ts";

/** The names read from a directory after a cursor, and whether the directory ended among them. */
export type NamesRead = { names: string[]; ended: boolean };

/** The directory stream and cursor a names read is made from. */
export type NamesReadOptions = { stream: DirectoryStream; skip: number; take: number };

/** One name read from a directory stream, kept when `keep` says so. */
export type NameReadOptions = { stream: DirectoryStream; names: string[]; keep: boolean };
