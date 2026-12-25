/**
 * The sweep that keeps each clone's install at its origin's lockfile (HEY-203): every `CLONE_INSTALL_MS` (ten minutes), each clone of `settings.clones` goes through {@link refreshClone}, which fetches,
 * compares the lockfile's blob with the stamp, and installs only when it moved, after the release-age check and never over a dirty tree or a checkout a `beforeTick` moves.
 *
 * One line on stderr for each outcome but `current`, and the same line is not said again while it stays the same, so a clone that is held for hours says so once.
 * A clone whose refresh throws (git cannot be asked, the network is down) is `failed` and the other clones still go.
 *
 * BEFORE THE CLONES, the sweep runs `project-checkout/mover.ts`'s pass: a project's checkout whose declared `beforeTick` nothing runs is moved by the board (HEY-247), so the "a mover moves it" that stands the refresh aside is true.
 */
import { execFile } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { messageOf } from "../../lib/attempt.ts";
import { levelLine } from "../../lib/level-line.ts";
import { sandboxGitEnv } from "../../lib/git-env.ts";
import { pnpmCliInvocation } from "../../lib/npm-cli-executable.ts";
import { realLocation } from "../../lib/real-location.ts";
import { registryPublishedAt } from "../../release-age/release-age.ts";
import { log } from "../pool/pool-state.ts";
import { defaultGit } from "../worktree-ready/worktree.ts";
import { projectCheckoutPass } from "../project-checkout/mover.ts";
import { refreshClone } from "./refresh.ts";
import type { RefreshDependencies } from "./refresh.types.ts";

/** How often the sweep runs: ten minutes. */
export const CLONE_INSTALL_MS = 600_000;

/** An install that runs longer than this is ended: a registry that stalls must not hold the sweep for good. */
const INSTALL_TIMEOUT_MS = 15 * 60_000;

/** How long a failure waits before the board is asked whether it is stopping: its signal and the end of the child it killed arrive together, in either order. */
const STOP_SIGNAL_MS = 500;

/** Whether the board has been told to stop, and the wait for its signal to be taken. */
type BoardStop = Readonly<{ isStopping: () => boolean; settle: () => Promise<unknown> }>;

/** What the sweep acts on: the `clones` by repository, `refresh` (how a refresh reaches git, pnpm, the registry and the host's projects), `projectCheckouts` (the pass that moves each project's checkout, HEY-247), and `say`, where a line goes. */
export type CloneInstallDeps = Readonly<{ clones: () => Readonly<Record<string, string>>; refresh?: RefreshDependencies; projectCheckouts?: () => Promise<void>; say?: (line: string) => void } & Partial<BoardStop>>;

/**
 * The sweep over `deps`, for `startFeedbackSweeps`.
 * @param deps the clones, the refresh seams (this machine's when absent) and the log (the board's when absent)
 * @param deps.clones the clones by repository
 * @param deps.refresh the refresh seams
 * @param deps.projectCheckouts the project-checkout pass, which runs first (this machine's when absent)
 * @param deps.say where a line goes
 * @param deps.isStopping whether the board has been told to stop (never, when absent)
 * @param deps.settle the wait before that is asked of a failure
 * @returns the sweep, which settles when every clone has been gone through
 */
export function cloneInstallSweep({ clones, refresh = liveRefresh(), projectCheckouts = projectCheckoutPass(), say = log, isStopping = () => false, settle = () => sleep(STOP_SIGNAL_MS) }: CloneInstallDeps): () => Promise<void> {
  const sayOnce = onceSaid(say);
  const stop: BoardStop = { isStopping, settle };
  return async () => {
    sayOnce("(project checkouts)", await projectCheckouts().then(() => null, (error: unknown) => failureLine(stop, error, `clone-install: the project checkouts could not be moved: ${messageOf(error).split("\n")[0]}`)));
    for (const [repo, clone] of Object.entries(clones())) sayOnce(repo, await lineOf({ repo, clone, refresh, stop }));
  };
}

/**
 * The line for the refresh of `clone`, `null` for `current`, with a throw as a `failed` line.
 * @param sweeping the clone and how it is refreshed
 * @param sweeping.repo the repository's name
 * @param sweeping.clone the clone's folder
 * @param sweeping.refresh the refresh seams
 * @param sweeping.stop whether the board is stopping
 */
async function lineOf({ repo, clone, refresh, stop }: Readonly<{ repo: string; clone: string; refresh: RefreshDependencies; stop: BoardStop }>): Promise<string | null> {
  const done = await refreshClone(repo, clone, refresh).catch(async (error: unknown) => ({ kind: "failed" as const, line: await failureLine(stop, error, `clone-install: ${repo}: failed: ${messageOf(error).split("\n")[0]}`) }));
  return done.kind === "current" ? null : done.line;
}

/** The `line` of the failure `error` as it is, or as info when a signal ended its child and `isStopping` says, once `settle` has waited, that it was the board's own stop (HEY-364). */
async function failureLine({ isStopping, settle }: BoardStop, error: unknown, line: string): Promise<string> {
  if (typeof (error as { signal?: unknown } | null)?.signal !== "string") return line;
  await settle();
  return isStopping() ? levelLine(`${line} (cut off by the board's stop)`, "info") : line;
}

/** A `say` for a clone's line that says it when it differs from the last one said for that clone. A `null` line forgets it. */
function onceSaid(say: (line: string) => void): (repo: string, line: string | null) => void {
  const last = new Map<string, string | null>();
  return (repo, line) => {
    if (line !== null && last.get(repo) !== line) say(line);
    last.set(repo, line);
  };
}

/**
 * The seams on this machine: real git, the corepack or PATH pnpm the workers use, the npm registry, the clock, and the host file's projects.
 * @returns the seams
 */
export function liveRefresh(): RefreshDependencies {
  return { git: defaultGit, published: registryPublishedAt(), now: Date.now, beforeTickOf: declaredBeforeTick, installArgv: () => ["pnpm", "install", "--frozen-lockfile"], run: runInstall };
}

/**
 * The `beforeTick` of a project whose checkout is `clone`, or `null`. A host file or declaration that cannot be read counts as declaring one: a mover that cannot be ruled out is not raced.
 * `host-config.ts` is imported here and not at the top: it resolves the home project as it loads, and an instance that starts must not need one for a sweep that has not run.
 * @param clone the clone's folder
 * @returns the command, or `null`
 */
async function declaredBeforeTick(clone: string): Promise<string | null> {
  try {
    return declaredIn(await import("../../host/host-config.ts"), clone);
  } catch (error) {
    return `(unreadable: ${messageOf(error).split("\n")[0]})`;
  }
}

/**
 * The `beforeTick` the projects of the host declare for the checkout `clone`.
 * @param config the `host-config.ts` module: its `readHostConfig`, `readBeforeTick` and `settingsOf`
 * @param clone the clone's folder
 */
function declaredIn(config: typeof import("../../host/host-config.ts"), clone: string): string | null {
  const { readHostConfig, readBeforeTick, settingsOf } = config;
  const project = readHostConfig().projects.find(({ checkout }) => realLocation(checkout) === realLocation(clone));
  return project === undefined ? null : readBeforeTick(settingsOf(project));
}

/**
 * `pnpm install --frozen-lockfile` in `cwd`, through the invocation the workers' pnpm resolves to, ended after {@link INSTALL_TIMEOUT_MS}.
 * @param cwd the clone's folder
 * @returns its exit status and what it printed
 */
function runInstall(cwd: string): Promise<{ status: number | null; output: string }> {
  const { command, args } = pnpmCliInvocation(["install", "--frozen-lockfile"]);
  return new Promise((resolve) => {
    execFile(command, args, { cwd, encoding: "utf8", env: sandboxGitEnv(), timeout: INSTALL_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024 },
      (error, stdout, stderr) => resolve({ status: error === null ? 0 : typeof error.code === "number" ? error.code : 1, output: `${stdout}\n${stderr}${error === null ? "" : `\n${error.message}`}` }));
  });
}
