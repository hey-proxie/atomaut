import type { App } from "../preflight-checks.types.ts";

/** A role the host declares an App for. */
export type RoleApp = Readonly<{ role: string; app: App }>;

/** The code repositories of one owner. */
export type OwnedRepos = Readonly<{ owner: string; repos: readonly string[] }>;
