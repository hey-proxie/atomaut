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
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { isPrimaryWorktree } from "./lib/git/primary-worktree.ts";
import { thrownFields } from "./lib/thrown.ts";
import { chooseReleaseTag, isReleaseTag, LATEST } from "./lib/versions/release-tag.ts";
import { gitIn } from "./lib/versions/tool-version.ts";
import { assertServiceManagerAllowed } from "./plugins/service-manager-under-tests.ts";
import type { GitRunner } from "./update-primary.types.ts";
import type { CheckoutSeams, FailedInstall, InstalledPrograms, LostPrograms, PendingFinding, PendingFindingsOptions, PendingFindingsWithRun, ProgramHolder, ProgramReaders, ProgramsLostQuery, RecordingInstaller, ReleaseAndTool, RestartDependencies, RestartUnitOptions, UpdateToolOptions } from "./update-tool.types.ts";
import { dependenciesPendingFinding, dependencyDrift, installDependencies } from "./update-tool/dependency-install.ts";
import type { DependencyInstall } from "./update-tool/dependency-install.types.ts";
import { migrateHostFileOfCheckout } from "./update-tool/host-file-migration.ts";
export { dependenciesAt, dependencyDrift, installCommand, installDependencies, satisfies } from "./update-tool/dependency-install.ts";
export type { DependencyDrift, DependencyInstall } from "./update-tool/dependency-install.types.ts";

/** The directory this file is in, real-pathed: the tool is reached through a symlink on some hosts, and git resolves the real one. */
const HERE = dirname(realpathSync(fileURLToPath(import.meta.url)));

/** @param run @returns {string[]} */
const tagNames = (run: GitRunner): string[] => run(["tag", "--list"]).split("\n").filter((name) => name !== "");

/**
 * THE INSTALL THE HELD CHECKOUT IS WAITING FOR, as `host:check` findings (`host-units/` adds them to `hostUnitDrift`, so the gate's `hostDriftOrders` wakes `orchestrator` with the
 * unit names from a tick that still runs). The SAME `programsLostByMove` and `dependencyDrift` the move asks, of the release it would pick, so the hold and the report cannot disagree. It
 * clears itself: once the install has rewritten the holders to name programs the release HAS, or `node_modules` holds the dependencies it declares, the next update advances.
 * A dependency finding is one `package.json` finding naming the command; `update-tool` runs that install itself on every tick, so it stands only after that install failed.
 *
 * THE REMEDY NAMES A FRESH TREE AT THE RELEASE because the installer must render from the NEW units and the checkout is the OLD tree; advancing first is the incident. The install and the
 * advance are ONE command line, to keep the window in which the units name programs the old tree lacks to seconds with a session awake. The install from the fresh tree is the unattended one, because
 * the `gh` wrapper is written only by the tool the host file names (HEY-428): that run installs the units and the launcher past the refusal and may exit 1. So the advance does not wait on its exit:
 * `update-tool` holds the checkout itself while anything installed still names a program the release lacks. The full install then runs from the advanced checkout, which writes the wrapper.
 *
 * `[]` ALSO WHEN IT COULD NOT LOOK (a checkout git cannot read), SAID on stderr: this finding is raised on evidence, and its absence is not a clean reading.
 * @param where what the host installed, and the checkout of the tool
 * @param where.tool the tool's checkout
 * @param where.toolVersion `"latest"`, or the release tag to hold the host at (`host.json`)
 * @param where.binDir the directory the installed launcher is in
 * @param where.prefix the prefix of the installed units' names
 * @param where.installedDir the directory the installed units are in
 * @param where.read how a file is read; `readFileSync` by default
 * @param where.readDir how a directory is listed; `readdirSync` by default
 * @param where.run git, run in `tool`; `gitIn(tool)` by default
 * @returns
 */
export function installPendingFindings({ tool, toolVersion, binDir, prefix, installedDir, read, readDir, run = gitIn(tool) }: PendingFindingsOptions): PendingFinding[] {
  try {
    return pendingFindingsOf({ tool, toolVersion, binDir, prefix, installedDir, read, readDir, run });
  } catch (error) {
    process.stderr.write(`CANNOT TELL whether a host install is pending (${String(thrownFields(error).message ?? error).split("\n", 1)[0]}).\n`);
    return [];
  }
}

function pendingFindingsOf({ tool, toolVersion, binDir, prefix, installedDir, read, readDir, run }: PendingFindingsWithRun): PendingFinding[] {
  const tag = chooseReleaseTag(tagNames(run), toolVersion);
  if (tag === null) return [];
  const holders = readProgramHolders({ installedDir, prefix, launcher: join(binDir, "atomaut") }, { read, readDir });
  const drift = dependencyDrift({ root: tool, tag, run });
  return [...programsLostByMove({ tag, holders, root: tool, run }).map((lost) => hostInstallPendingFinding(lost, { tag, tool })),
    ...(drift.length > 0 ? [dependenciesPendingFinding(drift, { tag, tool })] : [])];
}

/**
 * @param lost @param {{ tag: string, tool: string }} where @returns {{ unit: string, problem: string, detail: string }}
 * @param lost.holder the holder
 * @param lost.programs the programs
 */
function hostInstallPendingFinding({ holder, programs }: LostPrograms, { tag, tool }: ReleaseAndTool): PendingFinding {
  const fresh = `${tool}-install-${tag}`;
  return { unit: holder, problem: "host-install-pending",
    detail: `it runs ${programs.join(", ")}, which release ${tag} deletes or renames, so \`update-tool\` HOLDS the tool's checkout (${tool}) where it is and the unit still works. `
      + "THE CHECKOUT MAY NOT BE ADVANCED FIRST: that is the tick crash of 2026-10-09. Install from a fresh tree at the release, then advance, as ONE command line: "
      + `\`git -C ${tool} worktree add --detach ${fresh} refs/tags/${tag} && (cd ${fresh} && node src/commands/host-units-cli.ts --install --unattended); (cd ${tool} && node src/update-tool.ts && node src/commands/host-units-cli.ts --install)\`, `
      + `then \`git -C ${tool} worktree remove --force ${fresh}\`. Post whether a REMOVED line appeared. This finding clears when the installed units and launcher name programs the release has.` };
}

/** A file a command line can run: what the installed units and the launcher name. */
const PROGRAM_FILE = /\.(?:[cm]?[jt]s|sh)$/;

/** Where a relative path in a unit resolves when the unit names no `WorkingDirectory`: nowhere under a checkout. */
const NO_DIRECTORY = "/";

/**
 * Every installed service of the project's prefix and the installed launcher, as text. A launcher that is not there is skipped (a host without one has nothing to break);
 * any other read failure is thrown, so the caller says it could not look rather than reading "no holders" as "nothing at risk".
 * @param [deps] @returns {ProgramHolder[]}
 * @param deps.installedDir the string
 * @param deps.prefix the string
 * @param deps.launcher the string
 */
export function readProgramHolders({ installedDir, prefix, launcher }: InstalledPrograms,
  { read = readFileSync, readDir: readDirectory = readdirSync }: ProgramReaders = {}): ProgramHolder[] {
  const units = (readDirectory(installedDir) as string[]).map(String).filter((name) => name.startsWith(prefix) && name.endsWith(".service"))
    .map((name) => ({ holder: name, text: String(read(join(installedDir, name), "utf8")) }));
  try {
    return [...units, { holder: "the atomaut launcher", text: String(read(launcher, "utf8")) }];
  } catch (error) {
    if (thrownFields(error).code === "ENOENT") return units;
    throw new Error(`cannot read the installed launcher ${launcher}`, { cause: error });
  }
}

/**
 * The programs the holders run that the tracked tree has at HEAD and `tag` lacks. Git's tree, not the disk: an untracked `node_modules/tsx/...` is named by the same unit
 * line and is not the release's to keep. Empty when the move takes nothing a holder runs, which includes a program that is already absent (nothing left to lose).
 * @param move @returns {LostPrograms[]}
 * @param move.tag The programs the holders run that the tracked tree has at HEAD and `tag` lacks.
 * @param move.holders the list of ProgramHolder
 * @param move.root the string
 * @param move.run the function
 */
export function programsLostByMove({ tag, holders, root, run }: ProgramsLostQuery): LostPrograms[] {
  const filesAt = (ref: string) => new Set(run(["ls-tree", "-r", "--name-only", ref]).split("\n"));
  const [now, then] = [filesAt("HEAD"), filesAt(`refs/tags/${tag}`)];
  return holders
    .map(({ holder, text }) => ({ holder, programs: programsNamedBy(text, root).filter((path) => now.has(path) && !then.has(path)) }))
    .filter(({ programs }) => programs.length > 0);
}

/**
 * The tracked files, relative to `root`, that a unit's `Exec*=` lines or the launcher's `exec` line name. Read by SHAPE (a token ending in a source extension, resolved against
 * the unit's last `WorkingDirectory=`), because this file must not import `host-units/` (see `longRunningUnits`); `node_modules/...` and the like are named by the same
 * tokens and are dropped later by `programsLostByMove`, which asks git rather than the disk.
 * @param text @param {string} root @returns {string[]}
 */
export function programsNamedBy(text: string, root: string): string[] {
  const directory = text.matchAll(/^WorkingDirectory=-?(.*)$/gm).map((m) => m[1].trim()).toArray().at(-1) || NO_DIRECTORY;
  const commands = text.matchAll(/^(?:Exec[A-Za-z]*=|exec\s)(.*)$/gm).map((m) => m[1]).toArray();
  const named = commands.flatMap((command) => command.split(/[\s=]+/))
    .map((token) => token.replaceAll(/^["']|["']$/g, ""))
    .filter((token) => PROGRAM_FILE.test(token))
    .map((token) => relative(root, resolve(directory, token)));
  return [...new Set(named.filter((path) => path !== "" && !path.startsWith("..") && !isAbsolute(path)))];
}

/**
 * `systemctl`'s exit status for a unit it has no file for: a host with no `messaging` key has no listener, and nothing runs the old version to restart.
 */
const NOT_INSTALLED = 5;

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

function releaseToMove(root: string, run: GitRunner, toolVersion: string): string {
  assertPrimaryCheckout(root);
  assertCleanCheckout(root, run);
  run(["fetch", "--force", "--tags", "--quiet", "origin"]);
  const tags = tagNames(run);
  const tag = chooseReleaseTag(tags, toolVersion);
  if (tag === null) throw noTagRefusal(root, toolVersion, tags);
  return tag;
}

function assertPrimaryCheckout(root: string): void {
  if (!isPrimaryWorktree(root)) {
    throw new Error(`${root} is not a primary checkout (its .git is a linked worktree's, not a real directory) -- the tool's `
      + "checkout is a plain clone, and detaching a linked worktree would take it off the branch it is for.");
  }
}

function assertCleanCheckout(root: string, run: GitRunner): void {
  const dirty = dirtyPaths(run);
  if (dirty.length > 0) {
    throw new Error(`${root} has uncommitted changes to tracked files, so it was NOT moved:\n${dirty.join("\n")}\nThe tool's `
      + "checkout is read-only except fast-forward; commit the change where the tool is developed and discard it here.");
  }
}

/**
 * @param tag the release the move was to make
 * @param sha the commit the checkout stayed at
 * @param lost what the move would take from each holder
 * @returns
 */
function heldRefusal(tag: string, sha: string, lost: LostPrograms[]): string {
  const holders = lost.map(({ holder, programs }) => `${holder} runs ${programs.join(", ")}`).join("; ");
  return `atomaut HELD at ${sha}, NOT moved to ${tag} (host-install-pending): the move deletes or renames programs the installed units run -- ${holders}. `
    + "`host:check` reports host-install-pending and the gate wakes the installer; the checkout advances on the next update once the install has run.";
}

/**
 * @param tag the release the move was to make
 * @param sha the commit the checkout stayed at
 * @param install what the install reported
 * @param install.names the dependencies the install was for
 * @param install.command the command that runs the install
 * @param install.reason the last lines of the install's output
 * @returns
 */
function heldOnInstall(tag: string, sha: string, { names, command, reason }: FailedInstall): string {
  return `atomaut HELD at ${sha}, NOT moved to ${tag} (host-install-pending): its dependencies (${names.join(", ")}) are not in node_modules and the install FAILED: ${reason}. `
    + `The command was \`${command}\`. \`host:check\` reports host-install-pending with it; the checkout advances on the next update once the install succeeds.`;
}

/**
 * WHY NO TAG WAS CHOSEN, naming the pin or the missing release, and saying that nothing moved and that `origin/main` was not used instead.
 * @param root the tool's checkout
 * @param toolVersion `"latest"`, or the release tag the host is held at
 * @param tags the tags the checkout holds
 */
function noTagRefusal(root: string, toolVersion: string, tags: string[]) {
  const why = toolVersion === LATEST
    ? `it holds no release tag (v<major>.<minor>.<patch>) after fetching them; the tags it has: ${tags.join(", ") || "none"}`
    : `\`toolVersion\` pins ${toolVersion} and no such release tag exists after fetching them; the release tags it has: ${tags.filter(isReleaseTag).join(", ") || "none"}`;
  return new Error(`${root} was NOT moved: ${why}. It stays where it is and does NOT fall back to origin/main: the host runs a release, or the last one it ran.`);
}

/**
 * The tracked files a checkout has modified, staged or not: what makes it dirty. A list, so a refusal can name them.
 * @param run @returns {string[]}
 */
function dirtyPaths(run: GitRunner): string[] {
  return run(["status", "--porcelain", "--untracked-files=no"]).split("\n").filter((line) => line !== "");
}

/**
 * The long-running units' rendered names, read BEFORE the checkout moves: after it, `import()` would load the NEW tree's modules into this old process, and a
 * module that changed its exports would fail the restart this exists for. A host that cannot name them (no `units` declaration) is TOLD so and restarts none; the
 * move itself stands.
 * @returns
 */
async function longRunningUnits(): Promise<string[]> {
  try {
    const names = await renderedLongRunningNames();
    return names;
  } catch (error) {
    console.error(`CANNOT NAME THE LONG-RUNNING UNITS (${String(thrownFields(error).message ?? error).split("\n", 1)[0]}): none will be restarted if the checkout moves.`);
    return [];
  }
}

async function renderedLongRunningNames(): Promise<string[]> {
  const { readUnitsDeclaration } = await import("./host/host-config.ts");
  const { LONG_RUNNING_TEMPLATES, renderedName } = await import("./host-config/unit-templates.ts");
  const { prefix } = readUnitsDeclaration();
  return LONG_RUNNING_TEMPLATES.map((template) => renderedName(template, prefix));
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

/**
 * `try-restart` EACH LONG-RUNNING UNIT, because a process holding the old modules is a second version. It does nothing to a unit that is not running (a host
 * with no `messaging` key has no listener). A restart that fails is SAID on stderr and does not undo the move: the checkout is the version, and the listener
 * keeps running the old one until somebody reads this line.
 * @param units the list of string
 * @param [deps] `systemctl` and where the lines go
 * @param deps.exec the function
 * @param deps.out the Pick
 */
export function restartLongRunning(units: string[], { exec = execService, out = console }: RestartDependencies = {}) {
  for (const unit of units) restartUnit({ unit, exec, out });
}

/** `execFileSync` for the service manager, as `file` with `commandArguments` and `options`: a test run is refused before anything starts (HEY-373). */
function execService(file: string, commandArguments: string[], options: object): unknown {
  assertServiceManagerAllowed(file, commandArguments);
  return execFileSync(file, commandArguments, options);
}

function restartUnit({ unit, exec, out }: RestartUnitOptions): void {
  try {
    exec("systemctl", ["--user", "try-restart", unit], { encoding: "utf8", stdio: ["ignore", "inherit", "pipe"] });
    out.log(`restarted ${unit} (try-restart) so it runs the version above`);
  } catch (error) {
    if (thrownFields(error).status === NOT_INSTALLED) {
      out.log(`${unit} is not installed; nothing to restart`);
      return;
    }
    out.error(`COULD NOT RESTART ${unit}: ${String(thrownFields(error).message ?? error)}. It still runs the PREVIOUS atomaut version.`);
  }
}
