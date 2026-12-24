/**
 * The census of the git spawns in the tool's own source and tests: which files can spawn git, what command each spawn names, and which files
 * scrub `GIT_*` from it or are exempted with a reason. The tests that hold it are in `git-spawn-classification.test.ts`.
 */
import { toolSources, toolTests, type ToolFile } from "../tool-source.ts";

/**
 * The two modules a git-shelling file may import to be classified SAFE, matched by the specifier's LAST SEGMENT rather than its full path: every
 * real call site imports one of these as `@hey-proxie/toolchain/lib/git-env` or `@hey-proxie/toolchain/lib/git-sandbox` (a11ign/agent-org#522; the tool held
 * its own copies at `./lib/git-env.ts` until then), and a spelling with the `.ts` is still one. (The product's third, `git-safe-env.mjs`, is
 * worker-fleet's and never reaches this tool.)
 */
const CANONICAL_HELPER_IMPORT = /\b(?:from\s+|import\s*\(\s*)["'][^"']*\/(?:git-env|git-sandbox)(?:\.ts)?["']/;

/**
 * Every `.ts`/`.mjs` file in the tool's `src/`: its source AND its tests, a test that spawns git being the original motive. The canonical
 * helpers are not in this tree to be set aside: they are the toolchain's, and carry their own tests there.
 */
export function trackedSourceFiles(): ToolFile[] {
  return [...toolSources(), ...toolTests()];
}

/**
 * `<identifier>("git", ...)`, comments stripped first. Deliberately not anchored to `execFileSync` /
 * `spawnSync` / `execFile` / `spawn` by name: `install-git-hooks.mjs` calls `run("git", ...)` through an
 * injected seam precisely so it is testable without a real git binary, and a discovery anchored to the
 * four node:child_process names would miss exactly that indirection -- the same "static derivation
 * cannot be trusted" lesson CLAUDE.md already records for CLI flag scraping.
 */
/**
 * WHAT THIS POPULATION IS NOT, MEASURED 2026-09-09 AFTER IT MISSED A REAL COLLISION (#890).
 *
 * `trunk-revert-guard.test.ts` spawned `node packages/agent-org/src/trunk/trunk-revert-guard.ts` with `cwd` set to the real
 * checkout. That script runs `git fetch origin` unconditionally, so a `npm test` in any worktree fetched
 * into the SHARED primary `.git` and could collide with another worktree doing the same on the
 * remote-tracking refs. A test mutating the checkout that drives the fleet.
 *
 * THIS GUARD COULD NOT SEE IT, AND IS NOT WRONG. `SPAWNS_GIT_DIRECTLY` asks whether a file's own text
 * spawns `git`, because what it classifies is ENV SCRUBBING AT THE CALL SITE -- a question that only has
 * an answer where the call is. That file's first argument is `"node"`.
 *
 * WIDENING IT IS THE WRONG FIX, and the number says so. Following one hop -- a file naming a
 * `scripts/*.mjs` that itself spawns git -- adds 75 files to a population of 82, and most are false:
 * naming a script path in prose, a glob or an assertion is not spawning it. A classification everyone has
 * to argue with is one nobody maintains.
 *
 * THE HAZARD IS A DIFFERENT ONE AND NEEDS ITS OWN GUARD: a test that runs REAL code against the REAL
 * checkout, whatever the code spawns. 16 test files pass `cwd: REPO`-style to a spawn across 29 sites,
 * and most are harmless because the thing they run only reads. Separating the writers from the readers
 * is a row of its own, not a regex here.
 */
const SPAWNS_GIT_DIRECTLY = /\b\w+\(\s*["']git["']/;

/**
 * A spawn whose FIRST ARGUMENT is an expression that can still name git: `spawnSync(process.env.GIT ?? "git", ...)`, a ternary, a concatenation. The
 * literal-argument form above cannot see these, and the call is a git spawn with the same scrubbing duty. Only the first argument is read (up to
 * its comma), so a later `"git"` in the same call -- an argument, a log line -- does not classify it.
 */
export const SPAWNS_GIT_THROUGH_EXPRESSION = /\b(?:execFileSync|execFile|execSync|spawnSync|spawn)\(\s*[^,;]*?(?:["'`]git["'`]|\bGIT(?:_\w+)?\b)/;

/**
 * FILES WHERE THE LITERAL `"git"` IS DATA, NOT A SPAWN -- classified, never silently skipped.
 *
 * `SPAWNS_GIT_DIRECTLY` is deliberately broad: `<identifier>("git", ...)`, so an indirected call site
 * (`run("git", ...)` through an injected seam) cannot slip past a list of function names. The price of
 * that breadth is that it also matches a call passing the STRING `"git"` as an argument -- a fixture
 * asking "would this token resolve to an executable?", which spawns nothing at all.
 *
 * That price came due 2026-09-08T08:00:30Z: `acceptance-prose.test.ts` landed via #446 and turned trunk
 * RED on `onlyResolves("git")`, a two-line local predicate (`(token) => names.includes(token)`) in a file
 * whose ONLY imports are `node:test`, `node:assert/strict` and the module under test. It cannot spawn
 * anything; it has no `node:child_process` import to spawn with.
 *
 * **The wrong remedy was available and would have looked like a fix**: adding `sandboxGitEnv` to a file
 * that spawns no git. That satisfies the guard, ships a meaningless import, and teaches the next author
 * that the helper is a formality rather than a scrub -- which is how a real guard becomes a ritual. The
 * repository's own rule applies: a check must never demand a remedy for something it has not shown to be
 * a fault.
 *
 * So the exemption is EXPLICIT and carries its reason, the same shape `cli-flags.test.ts` uses for
 * `check-schema-migration.mjs`. It is not a bypass: every entry is asserted below to name a real tracked
 * file that genuinely imports no spawning capability, so an entry added to silence a REAL offender fails
 * on its own terms rather than passing quietly.
 */
export const GIT_IS_DATA_NOT_A_SPAWN: Record<string, string> = {
  "src/packaging/acceptance-prose.test.ts":
    'passes the string "git" to `onlyResolves()`, a local predicate standing in for the injected '
    + "`commandExists` seam -- the file imports node:test, node:assert/strict and the module under test, "
    + "and has no node:child_process import at all (the project's own #446, trunk red 2026-09-08T08:00:30Z)",
  "src/work-gate/causes/pr-reviews.ts":
    '`readWorktreeStamps(run = defaultSpawn)` passes `"git"` to an INJECTED `run`; the default is `defaultSpawn` from `../reads.ts`, which spawns with `sandboxGitEnv()` '
    + "-- the file imports no node:child_process, so nothing here can spawn (a11ign#5152, split out of work-gate.ts together with the helper it was classified through)",
  "src/row-claim.ts":
    '`git` is passed to an injected `run` whose default is `defaultRun` in `./row-claim/claim-runners-and-vocabulary.ts`, which spawns with `sandboxGitEnv()` '
    + "-- the file imports no node:child_process, so nothing here can spawn (split of row-claim.ts)",
  "src/row-claim/claim-worktree-creation.ts":
    '`git` is passed to an injected `run` whose default is `defaultRun` in `./claim-runners-and-vocabulary.ts`, which spawns with `sandboxGitEnv()` '
    + "-- the file imports no node:child_process, so nothing here can spawn (split of row-claim.ts)",
  "src/row-claim/claim-worktree-removal.ts":
    '`git` is passed to an injected `run` whose default is `defaultRun` in `./claim-runners-and-vocabulary.ts`, which spawns with `sandboxGitEnv()` '
    + "-- the file imports no node:child_process, so nothing here can spawn (split of row-claim.ts)",
  "src/row-claim/worktree-git-readings.ts":
    '`git` is passed to an injected `run` whose default is `defaultRun` in `./claim-runners-and-vocabulary.ts`, which spawns with `sandboxGitEnv()` '
    + "-- the file imports no node:child_process, so nothing here can spawn (split of row-claim.ts)",
  "src/wake-review-recheckout.test.ts":
    'its `git` is an injected fake seam (`checkout: { git, exists, link, root, repoRoot }`) that records each call '
    + "and answers from a map of tree heads -- the file imports node:test, node:assert/strict, node:fs/os/path and "
    + "the modules under test, and has no node:child_process import, so nothing here can spawn (#2771)",
};

/**
 * Files whose `git` calls go ONLY through an injected `run` seam, and which also spawn something else (`systemctl`) through `execFileSync`, so they
 * cannot be exempted above (that exemption needs no child_process import at all). Each says where the scrubbed default is. The test below proves
 * none of them spawns `git` directly.
 */
export const GIT_IS_INJECTED_SEAM: Record<string, string> = {
  "src/wake/ci-class-and-spares/spare-teardown.ts":
    '`git` is passed to an injected `run` (`parseWorktreeList(run("git", ...))`, `git("git", ...)`); the scrubbed default is `defaultSpawn` in `../../work-gate/reads/read-memo-and-exit.ts`, '
    + "which spawns with `sandboxGitEnv()`. The module's own child_process use is `systemctl` (the herdr restart time) in `interrupted-work-recovery.ts`, which is not git (a11ign#5152 split of wake.ts)",
  "src/wake/release-line-and-seats/claim-launch-and-release.ts":
    '`git` is passed to an injected `exec` (`exec("git", args, { cwd, env: {} })` in `launchWorktree`); the scrubbed default is `defaultExec` in `./claim-spawner.ts`, which spawns with `sandboxGitEnv()`; '
    + "the file imports no node:child_process, so nothing here can spawn (a11ign#5152 split of release-line-and-seats.ts)",
  "src/wake/release-line-and-seats/kept-trees-and-claim-target.ts":
    '`git` is passed to an injected `exec` (`exec("git", ...)` in `treeOfClosedPrBranch` and `settleGoneKept`); the scrubbed default is `defaultExec` in `./claim-spawner.ts`, which spawns with `sandboxGitEnv()`; '
    + "the file imports no node:child_process, so nothing here can spawn (a11ign#5152 split of release-line-and-seats.ts)",
  "src/work-gate/reads.ts":
    '`git` is passed to an injected `run` (`run("git", [...PROJECT_GIT, ...LS_REMOTE_ARGS])`); the scrubbed default is `defaultSpawn` in `./reads/read-memo-and-exit.ts`, which spawns '
    + "with `sandboxGitEnv()`. The file's own child_process use is `systemctl` (`systemctlRun`), which is not git (a11ign#5152 split of work-gate/reads.ts)",
  "src/prune-worktrees.ts":
    "`git` is passed to an injected `run`; the scrubbed default is `defaultRun` in `src/lib/worktree-git.ts`, which spawns with `sandboxGitEnv()`; the file imports no node:child_process, so nothing here can spawn",
  "src/prune-worktrees/dirty-recovery.ts":
    "`git` is passed to an injected `run` (each function takes its `run`, and the callers pass `run(\"git\", ...)`); the scrubbed default is `defaultRun` in `src/lib/worktree-git.ts`, which spawns with `sandboxGitEnv()`; the file imports no node:child_process, so nothing here can spawn (split of src/prune-worktrees.ts)",
  "src/prune-worktrees/git-activity.ts":
    "`git` is passed to an injected `run` (each function takes its `run`, and the callers pass `run(\"git\", ...)`); the scrubbed default is `defaultRun` in `src/lib/worktree-git.ts`, which spawns with `sandboxGitEnv()`; the file imports no node:child_process, so nothing here can spawn (split of src/prune-worktrees.ts)",
  "src/prune-worktrees/owner-holds.ts":
    "`git` is passed to an injected `run` (each function takes its `run`, and the callers pass `run(\"git\", ...)`); the scrubbed default is `defaultRun` in `src/lib/worktree-git.ts`, which spawns with `sandboxGitEnv()`; the file imports no node:child_process, so nothing here can spawn (split of src/prune-worktrees.ts)",
  "src/prune-worktrees/removal-and-log.ts":
    "`git` is passed to an injected `run` (each function takes its `run`, and the callers pass `run(\"git\", ...)`); the scrubbed default is `defaultRun` in `src/lib/worktree-git.ts`, which spawns with `sandboxGitEnv()`; the file imports no node:child_process, so nothing here can spawn (split of src/prune-worktrees.ts)",
  "src/prune-worktrees/salvage-pins.ts":
    "`git` is passed to an injected `run` (each function takes its `run`, and the callers pass `run(\"git\", ...)`); the scrubbed default is `defaultRun` in `src/lib/worktree-git.ts`, which spawns with `sandboxGitEnv()`; the file imports no node:child_process, so nothing here can spawn (split of src/prune-worktrees.ts)",
  "src/prune-worktrees/stranded-report.ts":
    "`git` is passed to an injected `run` (each function takes its `run`, and the callers pass `run(\"git\", ...)`); the scrubbed default is `defaultRun` in `src/lib/worktree-git.ts`, which spawns with `sandboxGitEnv()`; the file imports no node:child_process, so nothing here can spawn (split of src/prune-worktrees.ts)",
  "src/prune-worktrees/worktree-verdicts.ts":
    "`git` is passed to an injected `run` (each function takes its `run`, and the callers pass `run(\"git\", ...)`); the scrubbed default is `defaultRun` in `src/lib/worktree-git.ts`, which spawns with `sandboxGitEnv()`; the file imports no node:child_process, so nothing here can spawn (split of src/prune-worktrees.ts)",
};

/**
 * FILES WHOSE SPAWN COMMAND IS NOT A LITERAL AND CANNOT BE SHOWN TO BE GIT -- classified, never silently skipped.
 *
 * A command the file does not show (a parameter, a member read, a template with a substitution) is treated as a possible git spawn, because
 * skipping what cannot be read is the hole this guard exists to close. Most of these are the caller's command (`gh`, `node`, `pnpm`), so
 * the entry names where the value comes from. The verdict stays with the file: an exempted file must not spawn anything that can be git.
 */
export const COMMAND_IS_NOT_GIT: Record<string, string> = {
  "src/monitoring/install.ts": "`seams.run` is called only with the literals \"docker\", \"sh\", \"ssh-keygen\" and \"systemctl\", `seams.output` with \"ssh\", \"ssh-keygen\" and \"ip\", and the Vector binary the installer has just put at `<dir>/vector.new`; none is git",
  "src/monitoring/tunnel.host.test.ts": "a host test nothing runs without ATOMAUT_HOST_TESTS; the one command that is not a literal is a shell script the test itself writes, or /bin/sleep",
  "src/monitoring/vector.host.test.ts": "the command is the Vector binary `ATOMAUT_VECTOR_BIN` names, run as `vector test <file>`; a host test nothing runs without it",
  "src/install/shell-command/shell-command.ts": "the commands are the person's login shell (`$SHELL`, run as `-lic 'type agent-org'` or `-n <file>`), which is a shell and never git",
  "src/compile-cache/nodes-in-use.ts": "`askVersion` runs `<path> --version` only on a path whose basename is `node`: a PATH or install directory joined with it, an ExecStart word of that name, or a `/proc/<pid>/exe` link that points at one; never git",
  "src/host-kernel.ts": "the privileged command is REBOOT_ARGV (sudo systemctl reboot), compared by value before the spawn; the other argv literals are systemctl",
  "src/host/host-pnpm.ts": "the command is a PATH entry joined with \"pnpm\", so its basename is always pnpm",
  "src/suite-slots/suite-slot-hold.ts": "`ionice` is the PATH entry `requiredTools` found by that name, and the other spawn is the literal /bin/sh; never git",
  "src/plugins/real-seams.ts": "`realExec` (moved out of `active.ts` in A11-160) runs the program a bundled plugin asks for through its deps: the Linear plugin's `security` (the Keychain) and `claude` (its MCP); never git",
  "src/install/programs/plugin-install.ts": "`runProgram` is called only with the literals \"claude\" (plugin marketplace and install) and \"gh\" (repo view): every deps.run call in plugin-install.ts names one of them",
  "src/install/service/command-runs.ts": "the seam's default is only called with the literals launchctl, systemctl, systemd-analyze or tailscale",
  "src/messaging/asks/ask-ceo.ts": "pnpmCliInvocation returns process.execPath, a PATH file named pnpm, or corepack, and throws otherwise; never git",
  "src/host/node-strips-types.ts": "every binary is a PATH entry or an Exec program whose basename is node",
  "src/review/review-trust.ts": "the command is the pr-review-verdict file under the reviewer bin directory; the env var sets only the directory, not the basename",
  "src/ticket-mode/capture-command.ts": "`spawn`'s command is always process.execPath (node), running this checkout's own src/bin.ts with ticket:serve or ticket:ui; never git",
  "src/ticket-mode/jobserver/budget-host.ts": "`budget run` runs the caller's own command with the caller's own environment, as a shell would; scrubbing `GIT_*` would change what the caller asked for",
  "src/ticket-mode/pair-command.ts":"the command is the bun binary findBun returns: bunHomePath, or a PATH entry joined with bun",
  "src/ticket-mode/pool/pool-herdr.ts": "herdrServerCommand returns only the literals herdr or systemd-run, and the other execFile is the literal herdr",
  "src/ticket-mode/ticket-process/machine.ts": "`run`'s program is typed as the literals systemctl and systemd-run; never git",
  "src/ticket-mode/ticket-process/supervise-main.ts": "a ticket process's own command, given an environment built from PATH, HOME, LANG and the names its start asked for, so no `GIT_*` reaches it unasked (HEY-261)",
  "src/packaging/keyed-tree-pnpm-store.test.ts": "the command is node_modules/.bin/tool in a scratch tree the test writes itself, a shim script and never git",
  "src/ticks/work-tick-health.ts": "the node argument is process.execPath from work-tick's wakeCommand, its only production caller; tests pass a placeholder",
  "src/work-tick.ts": "the spawn commands are process.execPath and wakeCommand.node, which is process.execPath too",
  "src/agent-tool-update/host-seams.ts": "`run(program)` is called only with \"codex\", a file under the home's .local/bin, \"claude\", \"curl\" or \"herdr\" (hostSeams, and the tests that inject runProgram); none is git",
  "src/ticket-mode/remote-access/remote-process-runs.ts": "the command is always ssh: both argv builders of remote.ts, its one caller, begin with \"ssh\"",
  "src/work-tick/unit-facts.ts": "`run` is called only with the literal \"systemctl\", to read the unit's own facts",
  "src/gh-ledger/hourly-callers.test.ts": "argv[0] is process.execPath: the argv array is built from process.execPath on the line before the spawn",
  "src/test-host/private-tmp.test.ts": "RSTEST is the node_modules/.bin/rstest that findRstest locates, never git",
  "src/decision-run/brief.test.ts": "the match is spawn-shaped text inside a fixture string of the source check, not a call",
  "src/lib/walk-scope/allowlists-and-refusal.ts": "the match is the word spawn inside a string literal describing ChildProcess, not a call",
  "src/packaging/live-default-seams.test.ts": "the match is inside the FIXTURE_SCRIPT template string, not a call",
  "src/packaging/no-npm-spawn.test.ts": "the matches are spawn-shaped text inside fixture strings, not calls",
  "src/ticket-port/ticket-port.test.ts": "the matches are inside a fixture template string, not calls",
};

/**
 * FILES WHOSE SPAWN COMMAND CAN BE GIT ONLY THROUGH WHAT THE OPERATOR OR AN INSTALLED TOOL SUPPLIES, AND ARE DELIBERATELY NOT SCRUBBED.
 *
 * Each of these runs a command named by an env var or argv after `--` (the operator's own setting), or by a path an installed tool reports
 * for itself (codex's managed binary). Scrubbing `GIT_*` from them would change what that environment does: a behaviour the ticket does not
 * name. They are listed so a reviewer can decide, not hidden.
 */
export const COMMAND_SUPPLIED_BY_OPERATOR: Record<string, string> = {
  "src/board/board-document.ts": "the Chrome path is BOARD_DOCUMENT_CHROME when the operator sets it (checked only for existence), else a fixed candidate list; a git path there would run as the browser",
  "src/agents/codex-drift.ts": "the daemon program is the path codex app-server daemon reports for its own managed binary, run as reported; it is codex's own output, not a git spawn",
  "src/ticket-mode/fleet-boxes/read.ts": "the fleet client is `tickets.fleetCommand`, the argv the operator names in the host file (`fleet` by default), run with `status --json`; scrubbing GIT_* from it would change the client's own environment",
  "src/ticket-mode/wait-on/wait-read.ts": "the fleet job service's client is `tickets.fleetCommand`, the argv the operator names in the host file (`fleet` by default); scrubbing GIT_* from it would change the client's own environment",
  "src/suite-slots/suite-slots.ts": "the `run -- <command>` argv is the command the operator types after `--`; scrubbing it would change the operator's own environment",
};

/** The spawning capability a file must import before it can spawn anything, whatever the callee is named. */
export const CAN_SPAWN = /from\s+["']node:child_process["']|require\(\s*["']node:child_process["']/;

/**
 * A file spawns git either directly (matched above) or through `withGitSandbox`, which never appears as
 * a literal `"git"` call at the SITE it is used from -- `pre-commit-hook.test.ts`, `promotion-refuses-
 * dirty.test.ts` and `lab-reset-removal.test.ts` all migrated to it and, correctly, no longer contain the
 * literal string. Missing this second form would silently shrink the discovered population by exactly the
 * three files that motivated writing this test in the first place -- the "reader examining less than it
 * believes" failure named in this file's header, caught here by testing the discovery against the real
 * fixed files rather than trusting the regex on sight.
 */
/**
 * #1185: THE PER-SPAWN CHECK IS `local/git-spawn-scrubbed` IN a11ign, NOT IN THIS REPO. WHAT STAYS HERE, AND WHY.
 *
 * a11ign's rule asks, of each `execFileSync("git", …)`, whether its file imports AND calls a canonical helper,
 * and reports **at the spawn's line** on every lint run. atomaut has no such rule (ADR 0045 keeps the repos
 * apart), so the per-spawn check here is the tests below, and the sweep runs once in the PR suite.
 *
 * **Two things it cannot do, and they are why this file is not deleted:**
 *
 * 1. **THE POPULATION.** A rule sees one file at a time and has no census, so it cannot notice that the
 *    discovery pattern itself broke and matched nothing. `the discovery finds a non-trivial population`
 *    below is that guard, and a lint rule reporting zero is indistinguishable from a lint rule that
 *    matches nothing — which is #1165's shape and exactly what this repository files rows about.
 * 2. **THE EXEMPTIONS ARE VERIFIED, not merely listed.** `GIT_IS_DATA_NOT_A_SPAWN`'s test proves each
 *    entry names a tracked file that genuinely trips the pattern, does NOT import `node:child_process`,
 *    and carries a reason longer than a placeholder. The rule's `dataNotASpawn` option can only be a list;
 *    an exemption nobody checks is a bypass, and #1167's `guarded-by <symbol>` learned the same lesson.
 *
 * So: the per-spawn tests below hold the line, and the claims ABOUT THE SET sit beside them. Measured at the
 * conversion: 79 files spawn git and 79 scrub, so neither has a finding to make today.
 *
 * @param executable the file's own text, with its comments stripped
 */
export function spawnsGit(executable: string): boolean {
  return SPAWNS_GIT_DIRECTLY.test(executable) || SPAWNS_GIT_THROUGH_EXPRESSION.test(executable) || /\bwithGitSandbox\(/.test(executable);
}

/**
 * What a spawn's command can be, as far as its file shows: a literal, `process.execPath`, a `git` name, or a name the file binds.
 * `unresolved` is not a verdict of git. It is the admission that the guard cannot tell, and such a file must scrub or be exempted.
 */
type CommandVerdict = "git" | "not-git" | "unresolved";

const SPAWN_FUNCTIONS = "execFileSync|execFile|execSync|spawnSync|spawn";

/** A spawn call, up to the start of its first argument. */
const SPAWN_CALL = new RegExp(`\\b(?:${SPAWN_FUNCTIONS})\\(\\s*`, "g");

/** A file can spawn only if it imports `child_process`: a spawn-shaped call in a fixture string in any other file spawns nothing. */
const SPAWN_CAPABILITY = /["'](?:node:)?child_process["']/;

/** A `git` string, or a `GIT`/`GIT_*` name, anywhere in a command expression: `process.env.GIT ?? "git"`, a ternary, a concatenation. */
const NAMES_GIT = /["'`]git["'`]|\bGIT(?:_\w+)?\b/;

/** A name is followed through `const|let|var` at most this many times: `const a = "git"; const b = a; spawnSync(b)` resolves, a longer chain does not. */
const BINDING_HOPS = 2;

/**
 * A bound name's verdict, from its declarations in the same file. "Not git" is proven only when every use of the name is one of those
 * declarations or the command of a spawn: a parameter, a reassignment or a read the file does not show would be a use this cannot see.
 *
 * @param name the bound name being followed
 * @param executable the file's own text, with its comments stripped
 * @param hops how many bindings have been followed so far
 */
function bindingVerdict(name: string, executable: string, hops: number): CommandVerdict {
  if (hops >= BINDING_HOPS) return "unresolved";
  const initializers = initializersOf(name, executable);
  if (initializers.length === 0) return "unresolved";
  const verdicts = initializers.map((initializer) => commandVerdict(initializer, executable, hops + 1));
  if (verdicts.includes("git")) return "git";
  const onlyDeclaredAndSpawned = usesOnlyDeclaredAndSpawned(name, executable, initializers.length);
  return onlyDeclaredAndSpawned && verdicts.every((verdict) => verdict === "not-git") ? "not-git" : "unresolved";
}

function initializersOf(name: string, executable: string): string[] {
  const escaped = name.replace(/\$/g, "\\$");
  return [...executable.matchAll(new RegExp(`(?:const|let|var)\\s+${escaped}\\s*=(?![=>])([^\\n;]*)`, "g"))]
    .map((match) => match[1].trim());
}

function usesOnlyDeclaredAndSpawned(name: string, executable: string, declared: number): boolean {
  const escaped = name.replace(/\$/g, "\\$");
  const uses = executable.match(new RegExp(`(?<![.\\w$])${escaped}(?![\\w$])`, "g"))?.length ?? 0;
  const spawnUses = executable.match(new RegExp(`\\b(?:${SPAWN_FUNCTIONS})\\(\\s*${escaped}(?![\\w$])`, "g"))?.length ?? 0;
  return uses === declared + spawnUses;
}

const REASON: Record<"git" | "unresolved", string> = {
  git: "resolves to git, and its file does not import and call a canonical scrubbing helper",
  unresolved: "command is not a string literal and cannot be shown not to be git: scrub it through a canonical helper, or exempt it in COMMAND_IS_NOT_GIT with a reason",
};

/**
 * The spawns in a file whose command can be git and whose file neither scrubs nor is exempted, each named by its verdict.
 *
 * @param file the file's path, as the tracked list names it
 * @param executable the file's own text, with its comments stripped
 */
export function unscrubbedCommands(file: string, executable: string): string[] {
  if (usesCanonicalHelper(executable)) return [];
  const problems: string[] = [];
  for (const spawn of spawnCommands(executable)) {
    const problem = unscrubbedProblem(file, spawn);
    if (problem !== null) problems.push(problem);
  }
  return problems;
}

function unscrubbedProblem(file: string, { argument, verdict }: { argument: string; verdict: CommandVerdict }): string | null {
  if (verdict === "not-git") return null;
  const exempt = verdict === "unresolved" && (file in COMMAND_IS_NOT_GIT || file in COMMAND_SUPPLIED_BY_OPERATOR);
  if (exempt) return null;
  return `${file}: spawn(${argument}, ...) ${REASON[verdict]}`;
}

/**
 * Each spawn call in a file that can spawn, with the verdict for its command.
 *
 * @param executable the file's own text, with its comments stripped
 */
export function spawnCommands(executable: string): { argument: string; verdict: CommandVerdict }[] {
  if (!SPAWN_CAPABILITY.test(executable)) return [];
  return [...executable.matchAll(SPAWN_CALL)].map((match) => {
    const argument = firstArgument(executable, (match.index ?? 0) + match[0].length);
    return { argument, verdict: commandVerdict(argument, executable, 0) };
  });
}

/**
 * The text of a call's first argument, from `start` to the comma or closing bracket at depth zero.
 *
 * @param text the file's own text
 * @param start the offset just past the call's opening bracket
 */
function firstArgument(text: string, start: number): string {
  let depth = 0;
  let end = start;
  for (; end < text.length; end++) {
    const char = text[end];
    if (char === "(" || char === "[" || char === "{") depth++;
    else if (isCloser(char) && depth === 0) break;
    else if (isCloser(char)) depth--;
    else if (char === "," && depth === 0) break;
  }
  return text.slice(start, end).trim();
}

function isCloser(char: string): boolean {
  return char === ")" || char === "]" || char === "}";
}

function commandVerdict(command: string, executable: string, hops: number): CommandVerdict {
  const literal = /^(["'`])([^"'`$]*)\1$/.exec(command);
  if (literal) return literalVerdict(literal[2]);
  if (/^process\.(?:execPath|argv0)$/.test(command)) return "not-git";
  if (NAMES_GIT.test(command)) return "git";
  if (/^[A-Za-z_$][\w$]*$/.test(command)) return bindingVerdict(command, executable, hops);
  return "unresolved";
}

/**
 * A literal names git by its last path segment; an escape can spell git in a way the text does not show, so it is not proven.
 *
 * @param value the text between the quotes of a literal command
 */
function literalVerdict(value: string): CommandVerdict {
  if (value.includes("\\")) return "unresolved";
  return value.split("/").pop() === "git" ? "git" : "not-git";
}

/**
 * Imports one of the canonical helpers (by the specifier's last segment, so the package's and a relative one both count) AND actually calls it.
 *
 * @param executable the file's text, with its comments stripped
 */
export function usesCanonicalHelper(executable: string): boolean {
  if (!CANONICAL_HELPER_IMPORT.test(executable)) return false;
  return /\bsandboxGitEnv\(/.test(executable) || /\bwithGitSandbox\(/.test(executable);
}
