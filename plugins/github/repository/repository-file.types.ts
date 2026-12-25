import type { RepoPathEntry as RepositoryPathEntry } from "../../../src/plugins/contracts/code-host-repo-path.ts";

/** What a read asks for: the repository (`owner/name`), the path (empty for the root), and the ref (undefined for the default branch). */
export type RepositoryPathAsk = Readonly<{ repository: string; path: string; ref: string | undefined }>;

/** One item of the contents API's answer, as it arrives: each field unchecked. */
export type ContentsItem = Readonly<{ entries?: unknown; type?: unknown; name?: unknown; path?: unknown; size?: unknown; sha?: unknown; content?: unknown; encoding?: unknown; target?: unknown }>;

/** An item of a directory's listing that has the name, path and type the listing needs. */
export type ListedItem = ContentsItem & Readonly<{ type: RepositoryPathEntry["type"]; name: string; path: string }>;

/** Reads a file's raw text through `gh`, for a file whose contents the contents API did not send. */
export type RawTextReader = () => Promise<string>;

/** A failed `gh` answer in a test: the text it printed on stderr. */
export type FailedGhAnswer = { stderr: string };
