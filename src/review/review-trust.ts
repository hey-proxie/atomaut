/**
 * module: whether a pull request's REVIEWER reads it as the org's own work or as a stranger's (a11ign/agent-org#1311).
 *
 * A PULL REQUEST FROM OUTSIDE THE ORG IS READ, NEVER RUN. Its reviewer is started in a read-only sandbox with no network, with
 * no review checkout dependencies linked and no `gh` identity in its environment, and the verdict is posted by the gate, which is
 * outside that sandbox. Its text is the reviewer's only input, and a diff can say anything, so nothing in the reviewer's pane is
 * trusted to decide a merge; the gate only ever POSTS a verdict the reviewer wrote, at the head it names.
 *
 * THE TRUST DECISION IS IN CODE, NOT IN A PROMPT. A pull request is INSIDE only when GitHub says it is not from a fork
 * (`isCrossRepository === false`) AND its author is a login the host declares. Everything else is OUTSIDE, including an
 * unreadable field: a fail-closed default that costs a read-only review, never a run of someone else's code.
 *
 * A LEAF OF THE REVIEW PATH: it imports the host declaration, the `gh` account reader and the bot-login constants, and nothing that
 * starts a reviewer, so `work-gate/pr-orders.ts` and the reviewer gate can both read it.
 */
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { declaredGhAccount } from "../gh/gh-identity.ts";
import { GITHUB_ROLES, homeHostConfig, roleIdentity } from "../host/host-config.ts";
import type { HostConfig } from "../host/host-config.types.ts";
import { isUnreadable, readOrNull } from "../lib/unreadable.ts";
import type { Unreadable } from "../lib/unreadable.types.ts";
import { DEPENDENCY_BOT_LOGIN } from "../pulls/dependency-bot-login.ts";
import { REVIEWER_GH_CONFIG_DIR } from "../reviewer/reviewer-gh-config-directory.ts";
import type { DeclaredIdentities, DeclaredIdentitiesOptions, DoorRun, TrustedPullRequest, WorkersAppLoginOptions } from "./review-trust.types.ts";
export type { DeclaredIdentities, DoorRun } from "./review-trust.types.ts";
export { REVIEWER_GH_CONFIG_DIR } from "../reviewer/reviewer-gh-config-directory.ts";


export const INSIDE = "inside" as const;
export const OUTSIDE = "outside" as const;
export type ReviewTrust = typeof INSIDE | typeof OUTSIDE;

/**
 * THE LOGIN THE AUTOMATION WRITER (octo-sts) OPENS A PULL REQUEST AS. Moved here from `work-gate/pr-orders.ts`, which re-reads it from this
 * file, so a declared identity and the order that trusts it name the same account.
 */
export const AUTOMATION_WRITER_LOGIN = /^(?:app\/)?octo-sts(?:\[bot\])?$/i;

/**
 * THE LOGIN GITHUB'S COPILOT CODING AGENT OPENS A PULL REQUEST AS (`app/copilot-swe-agent`, `copilot-swe-agent[bot]`). The chairman ruled its
 * pull requests the org's own (a11ign/agent-org#2023): Copilot only works on an issue a member with write access assigns it, and it pushes to
 * a branch of the org's repository, never a fork, so `reviewTrustOf`'s fork test still applies to it. Without this, the tickets' reviewer
 * refuses its pull requests, and the member who assigned the work may not approve them on GitHub, so they could never merge hands-off.
 */
export const COPILOT_AGENT_LOGIN = /^(?:app\/)?copilot-swe-agent(?:\[bot\])?$/i;

/**
 * THE IDENTITIES THE HOST DECLARES, from the three places they are written down:
 *   - the `github.identity` roles of `host.json` in `github-apps` mode, each App's `slug` as `<slug>[bot]` (or `app/<slug>`);
 *   - the `user-accounts` logins the workers, leads and reviewer `gh` config directories hold (`hosts.yml`, read by {@link declaredGhAccount});
 *   - the bot and chairman logins the gate already trusts by name (octo-sts, dependabot and renovate, the Copilot coding agent, `CHAIRMAN_LOGINS`).
 *
 * A HOST WITH NO READABLE DECLARATION gets the constants and the reviewer's own account and nothing more. That is the fail-closed
 * direction: an account the host did not name is OUTSIDE, which costs a read-only review, and never INSIDE by accident.
 *
 * @param [seams] the host declaration and the user-account config directories
 * @param seams.host the host declaration; omitted, it is read from the home checkout, and a refusal to read it is no declaration at all
 * @param seams.configDirectories the user-account config directories, beside the host's own
 */
export function declaredIdentities({ host = declaredHost(), configDirectories = [] }: DeclaredIdentitiesOptions = {}): DeclaredIdentities {
  const pattern: RegExp[] = [DEPENDENCY_BOT_LOGIN, AUTOMATION_WRITER_LOGIN, COPILOT_AGENT_LOGIN];
  const directories = [...configDirectories, REVIEWER_GH_CONFIG_DIR];
  const declaration = readOrNull(host);
  if (declaration !== null) {
    directories.push(...hostConfigDirectories(declaration));
    pattern.push(...hostAppPatterns(declaration));
  }
  const exact = [...CHAIRMAN_LOGINS, ...declaredGhLogins(directories, readOrNull(host))];
  return { exact, pattern };
}

/**
 * The logins the `gh` config directories declare, read against `host`.
 * @param directories the `gh` config directories to read
 * @param host the host declaration the directories are read against
 */
function declaredGhLogins(directories: readonly string[], host: HostConfig | null): string[] {
  const logins: string[] = [];
  const uniqueDirectories = new Set(directories);
  for (const directory of uniqueDirectories) {
    const login = declaredGhAccount({ env: { GH_CONFIG_DIR: directory }, host: host ?? undefined }).login;
    if (login !== null) logins.push(login);
  }
  return logins;
}

/**
 * The workers' and leads' `gh` config directories of `host`, as `<dir>/gh`, the way the wrapper and `declaredGhAccount` read them. The bare
 * `<dir>` holds no `hosts.yml`, and reading it left `a11ign-ai-workers` undeclared, so its pull requests were reviewed as a stranger's.
 */
function hostConfigDirectories(host: HostConfig): string[] {
  return [join(host.gh.workers, "gh"), join(host.gh.leads, "gh")];
}

/** The login pattern of each role of `host` that is a GitHub App with a slug, in role order. */
function hostAppPatterns(host: HostConfig): RegExp[] {
  const patterns: RegExp[] = [];
  for (const role of GITHUB_ROLES) {
    const identity = roleIdentity(host, role);
    if (identity.mode === "github-apps" && identity.slug) patterns.push(appLogin(identity.slug));
  }
  return patterns;
}

/**
 * The login a GitHub App opens a pull request as, in the two spellings `gh` uses for it. Its `slug` is regex-escaped: a slug is a name, and
 * a `.` in it must not match anything else.
 */
function appLogin(slug: string): RegExp {
  const escaped = RegExp.escape(slug);
  return new RegExp(String.raw`^(?:app\/)?${escaped}(?:\[bot\])?$`, "i");
}

/**
 * The login the workers' App writes as, `<slug>[bot]`, or null when the host's workers role is not a `github-apps` identity with a slug (on a `user-accounts` host the workers' login is already in {@link declaredIdentities}' `exact`) or there is no host.
 * The `[bot]` spelling is the one a reply's author carries, which the GitHub plugin matches to GraphQL's bare name only for a Bot.
 *
 * @param [seams] the host declaration, read from the home checkout when omitted
 * @param seams.host the host declaration
 */
export function workersAppLogin({ host = declaredHost() }: WorkersAppLoginOptions = {}): string | null {
  if (isUnreadable(host)) return null;
  const identity = roleIdentity(host, "workers");
  return identity.mode === "github-apps" && identity.slug ? `${identity.slug}[bot]` : null;
}

function declaredHost(): HostConfig | Unreadable {
  try {
    return homeHostConfig();
  } catch {
    return { unreadable: "the host declaration" };
  }
}

/**
 * THE TRUST OF A PULL REQUEST, `pr` as GitHub returned it, against the `declared` identities. INSIDE only when it is not from a fork AND its author is declared; OUTSIDE for every other reading, a field
 * GitHub did not return included. `isCrossRepository` is read, not inferred from the author: a same-repository branch by an undeclared
 * account is a person the org did not name, and is read as a stranger's.
 */
export function reviewTrustOf(pr: TrustedPullRequest | null, declared: DeclaredIdentities): ReviewTrust {
  if (pr?.isCrossRepository !== false) return OUTSIDE;
  return isDeclaredLogin(String(pr.author?.login ?? ""), declared) ? INSIDE : OUTSIDE;
}

/**
 * Is `login` one the host declares as its own, among `declared`. Logins are compared without regard to case, as GitHub compares them.
 */
export function isDeclaredLogin(login: string, declared: DeclaredIdentities): boolean {
  if (login === "") return false;
  const lower = login.toLowerCase();
  return declared.exact.some((name) => name.toLowerCase() === lower) || declared.pattern.some((re) => re.test(login));
}

/**
 * THE CODEX ARGUMENTS OF AN OUTSIDE REVIEWER, from `arguments_`: every `sandbox_mode` pair the profile carries is dropped and `read-only` is put last, so
 * the one value that reaches codex is the read-only one whatever the profile says. Codex's read-only sandbox has no network and no write
 * outside what it is given, which is the point: the reviewer reads text and cannot run what the pull request contains.
 * @param arguments_ the codex arguments the profile gives
 */
export function outsideReviewArguments(arguments_: readonly string[]): string[] {
  const kept: string[] = [];
  for (let argumentIndex = 0; argumentIndex < arguments_.length; argumentIndex++) {
    if (arguments_[argumentIndex] === "-c" && arguments_[argumentIndex + 1]?.startsWith("sandbox_mode=")) {
      argumentIndex++;
      continue;
    }
    kept.push(arguments_[argumentIndex]);
  }
  return [...kept, "-c", 'sandbox_mode="read-only"'];
}

/**
 * THE ENVIRONMENT OF AN OUTSIDE REVIEWER'S PANE: `session` is the session name and `repository` the repository, and NOTHING that names a `gh` account. No
 * `GH_CONFIG_DIR`, no `GH_TOKEN`, no `ATOMAUT_GH_ROLE` (which selects the reviewer's App), no npm cache, since nothing is installed
 * for it. The override is not taken: a caller's variables are how a credential would reach a stranger's review.
 * @param session the session name the pane is started under
 * @param repository the repository the pane works in, or `null` when it names none
 */
export function outsideReviewerEnvironment(session: string, repository: string | null): Record<string, string> {
  return { A11Y_REVIEWER_SESSION: session, ...(repository === null ? {} : { GH_REPO: repository }) };
}

/**
 * The default door run: `file` is a script, so it is executed directly with `arguments_`, and `environment` adds to a PATH and a HOME and nothing else of the gate's environment.
 * @param file the door script
 * @param arguments_ the door's arguments
 * @param environment the variables the door is given, beside its PATH and HOME
 */
export const runDoor: DoorRun = (file, arguments_, environment) => {
  execFileSync(file, arguments_, { env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", ...environment }, stdio: ["ignore", "pipe", "pipe"] });
};

/**
 * #3390: THE CHAIRMAN'S OWN GITHUB LOGIN. A comment from it after the label went on is an answer. The org's accounts are deliberately
 * absent: `ceo` recording an answer is the half-finished state this check catches, and it is recognised by the provenance line instead.
 * A renamed account reads as "never answered" until this moves, which is the quiet direction, so a rename is a row to file.
 */
export const CHAIRMAN_LOGINS = Object.freeze(["DanBeckDev"]);
