/**
 * HEY-392: whether this board can push to a repository, asked as a dry-run push.
 *
 * `permissions.push` cannot answer it: it reads false for every repository under an App installation token. A dry run takes the same address and login as a run's push and creates nothing.
 *
 * A WRONG "NO" STOPS A REPOSITORY'S WORK, so only a refusal GitHub words as one, seen twice in a row, is `false`. A timeout, a network or server error, a rate limit, `Repository not found`, a failed login and a broken
 * checkout are all `null`, "could not ask". The push check's `isAccessRefusal` is not reused: it matches any `remote:` line, so a server error would read as a "no".
 */
import type { PluginDeps } from "../../../src/plugins/manifest.types.ts";

/** How long one dry run may take. */
const PUSH_TIMEOUT_MS = 30_000;

/** The branch the dry run names. Nothing is created. */
const PROBE_REF = "HEAD:refs/heads/atomaut-push-check";

/** What GitHub says when the account may not push. */
const REFUSALS = [/Permission to \S+ denied/i, /Write access to repository not granted/i, /repository was archived/i, /repository is read[- ]only/i];

/** A refusal that only says to come back later, whatever else it says. */
const RATE_LIMITED = /rate limit/i;

/** Where the dry run is made from: a checkout on this host, and its `origin` address, which says whether to go over SSH. */
type PushFrom = Readonly<{ checkout: string; origin: string }>;

/** What the question needs of the plugin's dependencies. */
type Run = PluginDeps["execAsync"];

/**
 * The address to ask about `repository` at, in the form `origin` is written in. Never the remote's name, whose address may be the old one. PURE.
 *
 * @param repository the `owner/name` to ask about
 * @param origin the checkout's `origin` address
 */
const pushAddress = (repository: string, origin: string): string =>
  (/^(git@|ssh:\/\/)/.test(origin) ? `git@github.com:${repository}.git` : `https://github.com/${repository}.git`);

/**
 * Whether this board can push to `repository` (`owner/name`): true, false after two refusals in a row, or null for "could not ask".
 *
 * @param repository the name the host knows the repository by now
 * @param from where the dry run is made from
 * @param run the plugin's runner
 */
export async function canPushTo(repository: string, from: PushFrom, run: Run): Promise<boolean | null> {
  const first = await dryRun(repository, from, run);
  return first === false ? dryRun(repository, from, run) : first;
}

/**
 * What one dry run said: it was let through, it was refused, or neither is known.
 *
 * @param repository the `owner/name` to ask about
 * @param from where the dry run is made from
 * @param run the plugin's runner
 */
async function dryRun(repository: string, from: PushFrom, run: Run): Promise<boolean | null> {
  const args = ["-C", from.checkout, "push", "--dry-run", "--no-verify", pushAddress(repository, from.origin), PROBE_REF];
  const result = await run("git", args, { timeoutMs: PUSH_TIMEOUT_MS, env: { GIT_TERMINAL_PROMPT: "0", ATOMAUT_GH_ROLE: "workers" } });
  if (result.status === 0) return true;
  const said = `${result.stderr}\n${result.stdout}`;
  return !RATE_LIMITED.test(said) && REFUSALS.some((refusal) => refusal.test(said)) ? false : null;
}
