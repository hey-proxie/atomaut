/**
 * The Apps of this host whose allowances are read: each role of `github.identity` that is an App, once for each App.
 * @module
 */
import { readFile } from "node:fs/promises";

import { GITHUB_ROLES, type GithubRole, readGithub } from "../../host-config/github-identity.ts";
import type { AllowanceAccount } from "../../plugins/contracts/allowances.types.ts";
import { REVIEWER_GH_CONFIG_DIR } from "../../reviewer/reviewer-gh-config-directory.ts";

const variablesOf = (role: GithubRole): Record<string, string> => ({ ATOMAUT_GH_ROLE: role, ...(role === "reviewer" && { GH_CONFIG_DIR: REVIEWER_GH_CONFIG_DIR }) });

/**
 * The accounts the host file at `path` declares: none on a host whose roles are all user accounts. Each is named by its App's slug, or by its role where the file names none.
 * @param path the host file
 */
export async function accountsOf(path: string): Promise<AllowanceAccount[]> {
  const host = JSON.parse(await readFile(path, "utf8")) as Record<string, unknown>;
  const { identity } = readGithub(host, path);
  const apps = new Map<string, AllowanceAccount>();
  for (const role of GITHUB_ROLES) {
    const declared = identity[role];
    if (declared.mode === "github-apps" && !apps.has(declared.appId)) apps.set(declared.appId, { app: declared.slug ?? role, env: variablesOf(role), pools: ["graphql", "rest"] });
  }
  return apps.values().toArray();
}
