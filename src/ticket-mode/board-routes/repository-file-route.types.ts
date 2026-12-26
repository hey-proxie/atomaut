import type { CodeHost } from "../../plugins/contracts/code-host.ts";

/** What the route reads through: the board's code host, and the repositories (`owner/name`) it works in. */
export type RepositoryFileRouteDependencies = Readonly<{ codeHost: CodeHost; repositories: () => Promise<readonly string[]> }>;

/** A request as the route reads it: its method, its path, and its query. */
export type RepositoryFileRequest = Readonly<{ method: string; path: string; query: URLSearchParams }>;

/** A refusal of the request, with the HTTP status to answer it with and why in words. */
export type Refusal = Readonly<{ status: 400 | 403; error: string }>;

/** What a read is asked for, once every part of the request is checked. */
export type Asked = Readonly<{ repository: string; path: string; ref: string | undefined }>;

/** The repository a name stands for, among the board's repositories. */
export type ResolvedRepository = Readonly<{ repository: string }>;

/** A part of the request that is refused, with why in words. */
export type PartRefusal = Readonly<{ error: string }>;
