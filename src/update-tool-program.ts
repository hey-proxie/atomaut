// @ts-check
/**
 * `update-tool`: the one way to move the tool's own checkout: fetch the release tags, refuse a dirty tree, detach at the newest tag (or the pinned one)
 * THE ANALOGUE OF `primary:update` FOR THE TOOL'S CHECKOUT -- #2793 (child 5b of #2623; ADR 0040, decision 3), changed by #3443 to follow RELEASES. Once
 * `host.json` names a `tool`, the `work-tick` unit runs from a checkout of the tool's own repository and its first `ExecStartPre` is this command.
 *
 * THE HOST RUNS ONE AGENT-ORG VERSION, THE NEWEST RELEASE TAG (chairman, 2026-10-04, #3443). This used to detach at `origin/main`, so every merge was live within
 * two minutes whether or not it was released, while a project that pins `github:a11ign/agent-org#semver:^0.7.0` ran the last RELEASE: two versions of one tool on
 * one host, and the older one ran everything the chairman touches. Now `host.json`'s `toolVersion` is `"latest"` (the newest tag) or `"vX.Y.Z"` (that tag: the
 * whole of a rollback), and a fix goes forward in the next tag. `release.yml` tags the merge that carries a changeset about nine minutes after it lands (measured
 * from the tag history, #3443), so a shipped-code merge is live then; a merge with NO changeset is never tagged and never live, which is the point.
 *
 *   node src/update-tool.ts
 *
 * A RELEASE TAG IS NOT AN ANCESTOR OF `main`: the release workflow commits the version bump on top of the merge and pushes that commit as the tag alone, so it is
 * reachable from no branch, and a plain `git fetch origin` does not bring it down. The fetch here NAMES TAGS (`--tags`), and the checkout is of the tag.
 *
 * A ROLLBACK TARGET MUST ITSELF FOLLOW TAGS: the checkout is a tag's tree, so the NEXT run is that tag's own `update-tool.ts`. Pin a release cut after #3443; a
 * pin to an older one is held for exactly one run and then moved to `origin/main` by that release's own code (measured in a scratch clone, 2026-10-04).
 *
 * NO TAG, NO MOVE, AND NO FALLBACK TO `origin/main`. With no `vX.Y.Z` tag, or a pinned one that is absent, it refuses by name and leaves the checkout where it is.
 * The unit's `-` prefix means the tick then runs the last good version, and the refusal is in the journal. A fallback would put a second version back on the host.
 *
 * IT UPDATES THE CHECKOUT THIS FILE LIVES IN, and no other. Not the working directory and not a path it is handed: a command that
 * took a path could be pointed at a project's checkout, and "never touches a project's checkout" is the one promise it makes. The
 * root is `git rev-parse --show-toplevel` of this file's own directory, and it refuses outside a primary checkout (a real `.git`
 * directory) for the reason `update-primary.ts` does: detaching a linked worktree takes it off the branch it is for.
 *
 * A DIRTY TREE IS REFUSED, NOT STASHED AND NOT RESET. The tool's checkout is read-only except fast-forward, so a modified tracked file
 * is somebody's edit made where none belongs, and moving under it would either lose it or fail half way. Untracked files are not
 * "dirty": git itself refuses a checkout that would overwrite one, and a build product in the tree must not stop the tool updating.
 *
 * A PROCESS THAT KEEPS ITS OLD MODULES LOADED IS A SECOND VERSION AGAIN, so when the checkout MOVES this command restarts the long-running units
 * (`LONG_RUNNING_TEMPLATES`: the chairman listener) with `systemctl --user try-restart`, which does nothing to a unit that is not running. It is done HERE, in the
 * work-tick's `ExecStartPre`, because that is the one place that knows the checkout moved; a path unit would have been a unit class of its own.
 *
 * A MOVE THAT WOULD DELETE A PROGRAM AN INSTALLED UNIT RUNS IS HELD, NOT MADE (a11ign/a11ign#4392). On 2026-10-09 agent-org#435 renamed `work-tick.mjs` and `update-tool.mjs`;
 * this command moved the checkout under the INSTALLED `a11ign-work-tick.service`, which still named them, and the tick crashed (exit 70). The tick is the only thing that
 * wakes `orchestrator`, whose job is to run `host:install`, so the break kept the one session that could mend it asleep. The programs are read off the installed units
 * and the installed `atomaut` launcher (a copy that `exec`s `src/bin.ts`: a rename of THAT breaks the command for every agent, not one unit); a tracked file at HEAD
 * that the release tag does not have is "lost by the move". With any lost the checkout STAYS, `host-units/` reports `host-install-pending` for the holders (the
 * gate's `hostDriftOrders` wakes `orchestrator` with their names), and once the install has rewritten them to name programs the tag HAS the same check passes and the
 * checkout advances. A program already missing at HEAD is not "lost": the move cannot make it worse, and holding for it would hold for ever.
 *
 * NO BUILD, AND AN INSTALL ONLY WHEN THE RELEASE'S `dependencies` ARE NOT WHAT `node_modules` HOLDS (a11ign/agent-org#714). This mover used to install nothing, on the ground that the tool
 * imported no third-party module (ADR 0040, decision 1) and its `.ts` files run as they are. agent-org#522 made `@hey-proxie/toolchain` a `dependency` at `^0.7.0` and imports it from the
 * programs of the tick, the gate and the launcher, while the host's checkout held toolchain 0.1.2: advancing onto a `node_modules` that lacks it is the tick crash of 2026-10-09
 * again, with the one session that mends it asleep. So the dependencies of the release's `package.json` are read BEFORE the move, and when `node_modules` does not hold them they are
 * installed first, IN A FRESH TREE BESIDE THE CHECKOUT (a worktree at the release, as the remedy of `host-install-pending` is): the live `node_modules` is never half-written under a
 * running tick, and there is no lockfile, so it is `pnpm install --prod --no-frozen-lockfile`, never a frozen install. Only when that install has succeeded is the finished `node_modules` renamed into
 * the checkout, and only then does the checkout move. An install that fails HOLDS the move (nothing advances, the tick runs the last good version) and `host:check` reports it as
 * `host-install-pending` with the command, through the same `dependencyDrift` the move asks. THIS FILE'S OWN IMPORTS MUST STAY `node:*` AND LOCAL: it has to run on the host that lacks the
 * dependency, which is the only host it is needed on. It checks on EVERY run, the checkout already being at the release included: an older mover that advanced without installing leaves
 * exactly that host, and an update that only looked when it moved would never mend it.
 *
 * THE HOST FILE IS THE ONE THING IT WRITES OUTSIDE ITS OWN CHECKOUT, and that file may stand in a project's `.agent-org`: it is rewritten only by a numbered migration, with a copy kept beside it.
 *
 * THE HOST FILE'S NUMBERED MIGRATIONS RUN AFTER THE MOVE AND BEFORE THE RESTARTS (HEY-475), on every run, moved or not, so that one waiting for a live run is tried again. They are a program of
 * the checkout, the release moved to (`update-tool/host-file-migration.ts`).
 */

import { realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { thrownFields } from "./lib/thrown.ts";
import { LATEST } from "./lib/versions/release-tag.ts";
import { gitIn } from "./lib/versions/tool-version.ts";
import type { GitRunner } from "./update-primary.types.ts";
import type { CheckoutSeams, ProgramHolder, RecordingInstaller, UpdateToolOptions } from "./update-tool.types.ts";
import { installDependencies } from "./update-tool/dependency-install.ts";
import type { DependencyInstall } from "./update-tool/dependency-install.types.ts";
import { heldOnInstall, heldRefusal } from "./update-tool/held-move.ts";
import { migrateHostFileOfCheckout } from "./update-tool/host-file-migration.ts";
import { programsLostByMove, readProgramHolders } from "./update-tool/installed-programs.ts";
import { longRunningUnits, restartLongRunning } from "./update-tool/long-running-restart.ts";
import { releaseToMove } from "./update-tool/release-to-move.ts";

export { dependenciesAt, dependencyDrift, installCommand, installDependencies, satisfies } from "./update-tool/dependency-install.ts";
export type { DependencyDrift, DependencyInstall } from "./update-tool/dependency-install.types.ts";

/** The directory this file is in, real-pathed: the tool is reached through a symlink on some hosts, and git resolves the real one. */
const HERE = dirname(realpathSync(fileURLToPath(import.meta.url)));

/**
 * The command line's work, after the block above refuses any flag (#164): a root argument is exactly what this command must not accept.
 * A swapped `node_modules` is a new version for a process that holds the old one, though the checkout did not move, so the long-running units restart then too.
 */
export async function updateFromCommandLine(): Promise<void> {
  await moveAndRestart(gitIn(HERE)(["rev-parse", "--show-toplevel"]).trim());
}

/**
 * The work of {@link updateFromCommandLine} on the checkout at `root`: move it, migrate the host file with the program it then holds, and restart the long-running units when something changed.
 * A test hands it a root; the command line never does.
 * @param root the tool's checkout
 * @param [seams] git, the service manager, the migration's start and where their lines go; each the real one by default
 * @param [seams.run] git, run in `root`
 * @param [seams.exec] the service manager
 * @param [seams.start] the start of the migration's program
 * @param [seams.out] where the lines go
 */
export async function moveAndRestart(root: string, { run = gitIn(root), exec, start, out = console }: CheckoutSeams = {}): Promise<void> {
  const before = run(["rev-parse", "HEAD"]).trim();
  const { homeHostConfig, hostConfigPath } = await import("./host/host-config.ts");
  const restartable = await longRunningUnits();
  const holders = await installedProgramHolders();
  const installer = recordingInstaller(root, run);
  console.log(updateTool(root, { run: run, toolVersion: homeHostConfig().toolVersion, lostByMove: (tag) => programsLostByMove({ tag, holders, root, run }), installDeps: installer.installDeps }));
  migrateHostFileOfCheckout({ root, hostPath: hostConfigPath(), start, out });
  if (installer.state.installed || run(["rev-parse", "HEAD"]).trim() !== before) restartLongRunning(restartable, { exec, out });
}

/**
 * The installer the command line hands `updateTool`: it installs the release's dependencies, and records whether it installed any.
 * @param root the tool's checkout
 * @param run git, run in `root`
 */
function recordingInstaller(root: string, run: GitRunner): RecordingInstaller {
  const state = { installed: false };
  const installDeclared = (tag: string): DependencyInstall => {
    const result = installDependencies({ root, tag, run });
    if (result.state === "installed") {
      state.installed = true;
      console.log(`installed ${result.names.join(", ")} for ${tag} into ${root}/node_modules before moving the checkout`);
    }
    return result;
  };
  return { installDeps: installDeclared, state };
}

/**
 * Move the tool's checkout to the release `toolVersion` names, and say which: `atomaut vX.Y.Z (<sha>)`.
 * The fetch NAMES TAGS (`--tags`): a release commit is reachable from no branch, so a plain fetch never brings its tag down. `--force`, since a tag
 * the remote moved is the remote's word and this clone has no tag of its own to protect.
 * The dependencies are installed BEFORE the checkout moves, and when it is already at the release too: what the new tree imports must be there before the new tree is.
 * @param root the tool's checkout
 * @param [options] git, the release to hold the host at, what the move would take from the installed units, and the install; each defaulted
 * @param [options.run] git, run in `root`
 * @param [options.toolVersion] `"latest"`, or the release tag to hold the host at (`host.json`)
 * @param [options.lostByMove] what moving to `tag` would take from the installed units; none by default, so a caller that cannot read them moves as before
 * @param [options.installDeps] puts the dependencies `tag` declares into `node_modules` BEFORE the checkout moves; nothing by default, so a caller that cannot install moves as before
 * @returns
 */
export function updateTool(root: string, options: UpdateToolOptions = {}): string {
  const { run = gitIn(root), toolVersion = LATEST, lostByMove = () => [], installDeps: installDeclared = () => ({ state: "current" }) } = options;
  const tag = releaseToMove(root, run, toolVersion);
  const lost = lostByMove(tag);
  if (lost.length > 0) return heldRefusal(tag, run(["rev-parse", "HEAD"]).trim(), lost);
  const install = installDeclared(tag);
  if (install.state === "failed") return heldOnInstall(tag, run(["rev-parse", "HEAD"]).trim(), install);
  run(["checkout", "--detach", `refs/tags/${tag}`, "--quiet"]);
  return `atomaut ${tag} (${run(["rev-parse", "HEAD"]).trim()})`;
}

/**
 * The installed units and launcher, read BEFORE the checkout moves (for `longRunningUnits`' reason). A host that cannot name them is TOLD so and moves as it always did:
 * holding on a read that failed would hold for ever.
 * @returns
 */
async function installedProgramHolders(): Promise<ProgramHolder[]> {
  try {
    const { homeHostConfig, readUnitsDeclaration } = await import("./host/host-config.ts");
    return readProgramHolders({ installedDir: `${process.env.HOME ?? ""}/.config/systemd/user`, prefix: readUnitsDeclaration().prefix, launcher: join(homeHostConfig().binDir, "atomaut") });
  } catch (error) {
    console.error(`CANNOT NAME THE INSTALLED PROGRAMS (${String(thrownFields(error).message ?? error).split("\n", 1)[0]}): the checkout moves without checking them.`);
    return [];
  }
}
