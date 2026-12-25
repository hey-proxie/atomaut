import type { GithubRole } from "../host/host-config.ts";

/**
 * One ledger file as the caller read it, and the role its workspaces belong to. THE FILE IS WHAT SEPARATES THEM, as `app-role-silent.ts` says: the workers' ledger, the
 * leads' (`managers`) and the reviewer's. A call with no workspace id is the `scheduler`'s, in either file.
 */
export type AuthorLedger = { home: GithubRole; lines: readonly string[] };

/** One ledger line read for its authoring time: the line, the role its file belongs to, the roles that count, and the times found so far. */
export type AuthorLineInput = { line: string; home: GithubRole; declaredRoles: readonly GithubRole[]; times: number[]; };
