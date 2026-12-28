/**
 * The accounts the board itself acts as, which a person's hold is told from (HEY-305). A leaf, so ticket mode asks it without loading what arms a pull request.
 *
 * @module
 */
import { join } from "node:path";

import { declaredGhAccount } from "../gh/gh-identity.ts";
import type { GithubRole } from "../host/host-config.ts";
import { GITHUB_ROLES, homeHostConfig, roleIdentity } from "../host/host-config.ts";
import type { HostConfig } from "../host/host-config.types.ts";
import { REVIEWER_GH_CONFIG_DIR } from "../reviewer/reviewer-gh-config-directory.ts";
import type { AccountDirectoryOf } from "./board-accounts.types.ts";

/** The `gh` config directory each role's login is held in on a host with user accounts. */
const ACCOUNT_DIRS: Partial<Record<GithubRole, AccountDirectoryOf>> = {
  workers: (host) => join(host.gh.workers, "gh"), managers: (host) => join(host.gh.leads, "gh"), reviewer: () => REVIEWER_GH_CONFIG_DIR,
};

/**
 * The accounts the board itself acts as: each role's App slug, or, for a role on a user account, the login its `gh` directory holds. NOT `declaredIdentities`, which also lists the chairman's logins, and those are a person's.
 * A `host` with no readable declaration has none, so everyone is a person.
 */
export function boardAccounts(host: HostConfig | null = declaredHost()): string[] {
  if (host === null) return [];
  return GITHUB_ROLES.flatMap((role) => {
    const identity = roleIdentity(host, role);
    if (identity.mode === "github-apps") return identity.slug ? [identity.slug] : [];
    const directory = ACCOUNT_DIRS[role]?.(host);
    const login = directory === undefined ? null : declaredGhAccount({ env: { GH_CONFIG_DIR: directory }, host }).login;
    return login === null ? [] : [login];
  });
}

function declaredHost(): HostConfig | null {
  try {
    return homeHostConfig();
  } catch {
    return null;
  }
}
