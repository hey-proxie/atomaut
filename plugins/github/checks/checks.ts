import type { PluginCheck, PluginDeps, PluginRepairs, PluginSettings, Repair } from "../../../src/plugins/manifest.ts";
import { rateLimitedUntilIn } from "../app-token.ts";
import { asyncAccountRunner } from "../gh.ts";
import { ensured } from "../onboard.ts";
import { type Account, githubRepoOf, installCommand, STACK_EXTENSION, stackExtensionIn, stackRequired, stacksOf, workerAccount } from "../stack/stack-extension.ts";

const STACK_DOCS = "https://github.github.com/gh-stack/";
const STACK_CHECK = "gh stack";
const AVAILABILITY_CHECK = "stacked pull requests";

const ok = (name: string, detail: string): PluginCheck => ({ name, ok: true, detail, fix: null });
const failed = (name: string, detail: string, fix: string): PluginCheck => ({ name, ok: false, detail, fix });

/**
 * Each GitHub repository a clone of this host names, once, as `owner/name`: the repositories the board opens pull requests in. A host with no GitHub clone names none.
 * @param deps the host's clones, and the `exec` that asks git for each one's origin
 */
export function githubRepositoriesOf(deps: Pick<PluginDeps, "clones" | "exec">): string[] {
  return [...new Set(Object.values(deps.clones).flatMap((path) => {
    const remote = originOf(path, deps);
    const repo = remote === null ? null : githubRepoOf(remote);
    return repo === null ? [] : [repo];
  }))];
}

/**
 * The origin remote of a clone, or null when it has none or git cannot say.
 * @param path the clone's folder
 * @param deps the `exec` that asks git
 */
function originOf(path: string, deps: Pick<PluginDeps, "exec">): string | null {
  const result = deps.exec("git", ["-C", path, "remote", "get-url", "origin"]);
  return result.status === 0 ? result.stdout.trim() : null;
}

/**
 * The `github/gh-stack` extension a worker's `gh stack link` needs, listed for the workers' account: a failure with the install command when it is missing. Once it is listed,
 * each GitHub repository a clone names is asked whether GitHub makes stacked pull requests available to it. Nothing on a host whose `stack` setting is false.
 * @param settings the plugin's settings: the code host's `gh` block and its `stack` flag
 * @param deps the host's dependencies, for the environment, the clones and `exec`
 */
export async function stackChecks(settings: PluginSettings, deps: PluginDeps): Promise<PluginCheck[]> {
  if (!stackRequired(settings)) return [];
  const account = workerAccount(settings.gh, deps.env);
  const listing = await asyncAccountRunner(deps, account)(["extension", "list"]);
  if (listing.status !== 0) return [unlistedExtensions(listing)];
  const found = stackExtensionIn(listing.stdout);
  if (found === null) return [missingExtension(settings, deps, account)];
  return [installedExtension(account, found.version), ...(await stacksChecks(account, deps))];
}

function unlistedExtensions(listing: Readonly<{ status: number | null; stderr: string }>): PluginCheck {
  const why = listing.stderr.trim().split("\n")[0] || `exit ${listing.status}`;
  return failed(STACK_CHECK, `\`gh\` could not list its extensions, so the extension a worker links a stacked pull request with is not checked: ${why}`,
    "install the GitHub CLI and put `gh` on PATH, then run `atomaut onboard`");
}

function missingExtension(settings: PluginSettings, deps: PluginDeps, account: Account): PluginCheck {
  const missing = failed(STACK_CHECK, "`gh stack` is not installed, so a worker cannot link a stacked pull request", `${installCommand(account)}, or run \`atomaut onboard\``);
  return deps.repairs === undefined ? missing : { ...missing, repair: stackRepair(settings, deps, deps.repairs) };
}

function installedExtension(account: Account, version: string): PluginCheck {
  const scope = account.GH_CONFIG_DIR === undefined ? "this machine's gh account" : `GH_CONFIG_DIR=${account.GH_CONFIG_DIR}`;
  return ok(STACK_CHECK, `${STACK_EXTENSION} ${version} (for ${scope})`);
}

/**
 * The stacking row's repair: the extension installed for the workers' account, as onboard and the update install it.
 * @param settings the plugin's settings, for the workers' account
 * @param deps the host's dependencies, for the environment and `ensured`
 * @param repairs the repair helpers that guard the install
 */
function stackRepair(settings: PluginSettings, deps: PluginDeps, repairs: PluginRepairs): Repair {
  return repairs.guarded(`run \`${installCommand(workerAccount(settings.gh, deps.env))}\``, () => {
    const { stack } = ensured(settings, deps);
    if (stack.state === "failed") throw new Error(`could not install the ${STACK_EXTENSION} extension: ${stack.reason}`);
    return stack.state === "installed" ? `installed the ${STACK_EXTENSION} extension (${stack.version})` : `the ${STACK_EXTENSION} extension is installed already (${stack.version})`;
  });
}

/**
 * Whether GitHub makes stacked pull requests available to each GitHub repository a clone names. A host with no GitHub clone adds no check.
 * @param account the workers' account that the `gh` calls run as
 * @param deps the host's dependencies, for the clones and `execAsync`
 */
async function stacksChecks(account: Account, deps: PluginDeps): Promise<PluginCheck[]> {
  const repos = await githubRepositoriesOfAsync(deps);
  if (repos.length === 0) return [];
  const run = asyncAccountRunner(deps, account);
  const readings = await Promise.all(repos.map(async (repo) => [repo, await stacksOf(run, repo)] as const));
  return [availabilityOf(repos, readings)];
}

function availabilityOf(repos: readonly string[], readings: readonly (readonly [string, Awaited<ReturnType<typeof stacksOf>>])[]): PluginCheck {
  const refused = readings.filter(([, reading]) => reading.kind === "refused").map(([repo]) => repo);
  if (refused.length > 0) {
    return failed(AVAILABILITY_CHECK, `GitHub refuses stacked pull requests for ${refused.join(", ")}`,
      `stacked pull requests are a GitHub preview that must be available to each repository: confirm ${refused.join(", ")} has access, or, where your organization controls previews, the organization, and that the workers' account can see it; see ${STACK_DOCS}`);
  }
  const unread = unreadOf(readings);
  if (unread.length > 0) {
    return failed(AVAILABILITY_CHECK, `GitHub's answer could not be read for ${unread.join("; ")}`, "run `gh api repos/<owner>/<repo>/stacks` with the workers' GH_CONFIG_DIR to see why");
  }
  return ok(AVAILABILITY_CHECK, `available for ${repos.join(", ")}`);
}

/** What the `readings` could not read, each with why. A rate limit is named only when it is all that happened (HEY-75): beside another reason, the row is a failure and not a warning. */
function unreadOf(readings: Parameters<typeof availabilityOf>[1]): string[] {
  const unread = readings.flatMap(([repo, reading]) => (reading.kind === "unknown" ? [`${repo}: ${reading.reason}`] : []));
  const others = unread.filter((said) => rateLimitedUntilIn(said) === null);
  return others.length === 0 ? unread : others;
}

/**
 * {@link githubRepositoriesOf} without holding the process still.
 * @param deps the host's clones, and the `execAsync` that asks git for each one's origin
 */
export async function githubRepositoriesOfAsync(deps: Pick<PluginDeps, "clones" | "execAsync">): Promise<string[]> {
  const remotes = await Promise.all(Object.values(deps.clones).map((path) => originOfAsync(path, deps)));
  return [...new Set(remotes.flatMap((remote) => {
    const repo = remote === null ? null : githubRepoOf(remote);
    return repo === null ? [] : [repo];
  }))];
}

/**
 * {@link originOf} without holding the process still.
 * @param path the clone's folder
 * @param deps the `execAsync` that asks git
 */
async function originOfAsync(path: string, deps: Pick<PluginDeps, "execAsync">): Promise<string | null> {
  const result = await deps.execAsync("git", ["-C", path, "remote", "get-url", "origin"]);
  return result.status === 0 ? result.stdout.trim() : null;
}
