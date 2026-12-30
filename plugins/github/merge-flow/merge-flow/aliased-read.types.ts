import type { Gh } from "../../index.types.ts";
import type { RepositoryParts } from "./answers.types.ts";

/** A repository of a list, by its `owner/name` and its name's two parts, once it is known to be `owner/name`. */
export type NamedRepositoryKey = { repository: string };

/** The repositories that are `owner/name`, with their parts, and the answer of each of the repositories before any is read: null. */
export type AliasesOf<T> = { named: (NamedRepositoryKey & RepositoryParts)[]; none: Record<string, T | null> };

/** What reading an aliased answer is asked besides the repositories and their fields: the reader of one repository's answer and the `gh` runner. */
export type AliasedRead<T> = { read: (answer: unknown) => T | null; run: Gh };

/** What answering named repositories is asked besides them: every repository's null, the answer's `data` and the reader of one repository's answer. */
export type AnsweredBy<T> = { none: Record<string, T | null>; data: Record<string, unknown> | null; read: (answer: unknown) => T | null };
