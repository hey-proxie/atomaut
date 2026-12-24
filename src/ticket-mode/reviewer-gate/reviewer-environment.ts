/**
 * The reviewer's checkout path, token directory, app and the environment its pane runs with (HEY-91).
 *
 * @module
 */

import { REVIEWER_GH_CONFIG_DIR } from "../../review/review-trust.ts";
import { HOST_CONFIG_ENV, hostConfigPath, type AppIdentity, homeHostConfig, roleIdentity } from "../../host/host-config.ts";
import { fileURLToPath } from "node:url";
import { firstLine } from "../../agents/herdr-agents.ts";
import { reviewerInstance } from "../../review/review-attribution.ts";
import { codeRepositoryOf } from "./repository-scopes.ts";
import { ownPackagesEnvironment } from "./own-packages.ts";

/**
 * The environment a reviewer instance's workspace starts with: its own `gh` account; as `A11Y_REVIEWER_SESSION`, the
 * name `pr-review-verdict` writes into the attribution status (#2127) -- without it the review posts UNATTRIBUTED --
 * as `npm_config_cache`, a cache the instance can WRITE (#2498), and as `ATOMAUT_GH_ROLE=reviewer`, which is how the `gh` wrapper
 * learns to use the reviewer's GitHub App when `host.json` declares one (a11ign/a11ign#5044; with none declared it changes nothing, as the
 * reviewer's config names no role by itself, #817). An `override` wins, key by key, as in `spawnEnvironment` (`wake/pull-request-spawn-orders.ts`).
 *
 * THE CACHE LIVES IN THE INSTANCE'S OWN TREE, NOT UNDER `HOME` AND NOT UNDER `/tmp`. Measured 2026-09-25 with `codex sandbox`
 * under the reviewer's own policy (`workspace-write`, `writable_roots = ["/tmp"]`): the checkout and `/tmp` are writable and
 * `~/.npm` and the checkout's parent are not, so `npx` in a tree with no dependencies died with `rofs` writing `~/.npm/_logs`.
 * `/tmp` is RAM-backed ({@link REVIEW_CHECKOUT_ROOT}); `node_modules/.cache` is gitignored and goes with the tree when
 * `removeReviewCheckout` (`reviewer-gate-sync.ts`) removes it, so nothing outlives the pull request.
 *
 * THE APP TOKEN IS CACHED THERE TOO (agent-org#1342): `A11Y_APP_TOKEN_DIR` is `node_modules/.cache/app-tokens` in the same tree. `plugins/github/wrapper/gh`'s
 * `app_token` writes the minted token, its `.err` and its `.failed` to that directory, and its default (`~/.cache/a11ign/app-tokens`) is read-only
 * in the sandbox, so every mint failed there once the token an unsandboxed caller had cached expired. Since #1347 a failed mint REFUSES the
 * reviewer's call, so from 2026-10-13 ~16:06Z no reviewer could post a verdict without improvising a cache of its own.
 *
 * A KEYED REPOSITORY'S REVIEWER ALSO GETS `ATOMAUT_HOST` ({@link hostConfigPath}), as row mode's `spawnEnvironment` gives every worker (#850). Its
 * checkout (an atomaut one) holds no `.agent-org/project.json`, so any Acceptance that imports the project's vocabulary refused at import:
 * agent-org#1378's `src/pr-owner-routing.test.ts` died in review as `Cannot access 'RESOURCES' before initialization` while it passed 11/11 in its
 * worker's pane. The primary's checkout declares its own project, so its reviewer is not given one.
 *
 * A TREE WITH ITS OWN PACKAGES also names its own pnpm store ({@link ownPackagesEnvironment}, HEY-275).
 *   @param session the reviewer's session
 *   @param override the caller's overrides, spread over the rest
 *   @param [tree] the instance's checkout
 */
export function reviewerEnvironment(session: string, override: Record<string, string> = {}, tree: string = reviewCheckoutPath(session)): Record<string, string> {
  const repo = reviewedRepositoryOf(session);
  return { GH_CONFIG_DIR: REVIEWER_GH_CONFIG_DIR, ATOMAUT_GH_ROLE: "reviewer", A11Y_REVIEWER_SESSION: session,
    npm_config_cache: `${tree}/node_modules/.cache/npm`, A11Y_APP_TOKEN_DIR: reviewerTokenDir(tree), ...ownPackagesEnvironment(tree),
    ...(repo === null ? {} : { GH_REPO: repo, [HOST_CONFIG_ENV]: hostConfigPath() }), ...override };
}

/**
 * Where the reviewer's token lives in its tree: `plugins/github/wrapper/gh` reads `reviewer.token` here, and `ensureReviewerToken` (`reviewer-gate-sync.ts`) writes it.
 * @param tree the reviewer instance's checkout, which holds the token folder
 */
export const reviewerTokenDir = (tree: string) => `${tree}/node_modules/.cache/app-tokens`;

/**
 * THE REVIEWER'S APP TOKEN IS MINTED BY WAKE, NOT BY THE SANDBOX (agent-org#1348). The key is `-rw-------` for the user a workspace-write sandbox
 * runs as, so a reviewer that mints for itself can read it. Wake runs unsandboxed: it mints into the instance's token directory BEFORE the pane
 * opens, and again on a tick when the token has less than {@link REVIEWER_TOKEN_REFRESH_SECONDS} left. `plugins/github/wrapper/gh` uses the file while it lasts
 * and mints only when it is stale, which the refresh keeps from happening.
 */
export const REVIEWER_TOKEN_REFRESH_SECONDS = 1800;

/** The minter is the GitHub plugin's program, run by its path and never imported (core imports no plugin's code). */
export const APP_TOKEN_SCRIPT = fileURLToPath(new URL("../../../plugins/github/app-token.ts", import.meta.url));

export const APP_TOKEN_MINT_TIMEOUT_MS = 30_000;

/** The reviewer's app as the host declares it: `app` is `null` when the reviewer takes a user account (nothing is minted, as before); `unknown` is the reason the declaration could not be read. */
export type ReviewerApp = { app: AppIdentity | null; } | { unknown: string; };

/**
 * agent-org#1348: `homeHostConfig` REFUSES and never defaults, so an UNREADABLE declaration is not "no app" -- the reviewer's app is unknown, and a mint for it
 * is refused by name by `reviewerTokenMinter` in `reviewer-gate-sync.ts`. Reading the declaration is `read`, so a test can make it fail.
 */
export function reviewerAppOf(read: () => ReturnType<typeof homeHostConfig> = homeHostConfig): ReviewerApp {
  const declaration = declarationOf(read);
  if ("unknown" in declaration) return declaration;
  const identity = roleIdentity(declaration.declared, "reviewer");
  return { app: identity.mode === "github-apps" ? identity : null };
}

function declarationOf(read: () => ReturnType<typeof homeHostConfig>): { declared: ReturnType<typeof homeHostConfig>; } | { unknown: string; } {
  try {
    return { declared: read() };
  } catch (cause) {
    return { unknown: `the host's declaration cannot be read, so the reviewer's app is unknown: ${firstLine(cause instanceof Error ? cause.message : String(cause))}` };
  }
}

/**
 * The repository a KEYED instance's pull request lives in, or `null` for the primary's instance (and for a session that is none):
 * `pr-review-verdict` (the verdict door) defaults to the primary's repository and reads `GH_REPO` for any other (#2952), so a
 * verdict posted without it would be refused or, worse, land on the primary's pull request of the same number (#2969).
 * @param session the reviewer's session
 */
export function reviewedRepositoryOf(session: string): string | null {
  const instance = reviewerInstance(session);
  return instance === null || instance.key === "" ? null : codeRepositoryOf(instance.key);
}

/**
 * WHERE A REVIEWER'S TREE LIVES: ON DISK, NOT UNDER `/tmp`. `/tmp` is RAM-backed on this host and 58% full when
 * this was measured (2026-09-24), and a per-PR tree that is never removed there is #2163's defect. A tree here
 * costs disk and, if a teardown ever fails, leaks disk.
 */
export const REVIEW_CHECKOUT_ROOT = `${process.env.HOME}/reviews`;

/**
 * The path of `session`'s tree: named for the instance, and so for the pull request it may never leave.
 * @param session the reviewer's session, which names the tree
 * @param root the folder the trees are kept in, by default `REVIEW_CHECKOUT_ROOT`
 */
export function reviewCheckoutPath(session: string, root: string = REVIEW_CHECKOUT_ROOT) {
  return `${root}/${session}`;
}
