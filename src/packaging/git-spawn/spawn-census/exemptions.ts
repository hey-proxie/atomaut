/** The files the census classifies by hand, each with its reason: `git` as data, git behind an injected seam, a command that is not git, and one the operator supplies. */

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
 * **The wrong remedy was available and would have looked like a fix**: adding `sandboxGitEnvironment` to a file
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
  "src/ticket-mode/board-use/program-count.test.ts":
    'passes the string "git" to `programName()` and into a made channel message, to check what a start is counted under -- the file imports no node:child_process, '
    + "so nothing here can spawn (HEY-677)",
  "src/packaging/git-reads/git-reads-name-their-checkout.test.ts":
    'holds `execFileSync("git", ...)` only as fixture TEXT that its own call-site parser reads (the pre-#3363 `defaultGit`, and a wrapped call); '
    + "the file imports no node:child_process, and its repositories are in `git-reads-name-their-checkout.e2e.test.ts`",
  "src/packaging/acceptance/acceptance-prose.test.ts":
    'passes the string "git" to `onlyResolves()`, a local predicate standing in for the injected '
    + "`commandExists` seam -- the file imports node:test, node:assert/strict and the module under test, "
    + "and has no node:child_process import at all (the project's own #446, trunk red 2026-09-08T08:00:30Z)",
  "src/row-claim/claim-writes/worktree-claim.ts":
    '`git` is passed to an injected `run` whose default is `defaultRun` in `../claim-runners-and-vocabulary.ts`, which spawns with `sandboxGitEnvironment()` '
    + "-- the file imports no node:child_process, so nothing here can spawn (split of row-claim.ts)",
  "src/row-claim/worktree/claim-worktree-creation.ts":
    '`git` is passed to an injected `run` whose default is `defaultRun` in `../claim-runners-and-vocabulary.ts`, which spawns with `sandboxGitEnvironment()` '
    + "-- the file imports no node:child_process, so nothing here can spawn (split of row-claim.ts)",
  "src/row-claim/worktree/claim-worktree-removal.ts":
    '`git` is passed to an injected `run` whose default is `defaultRun` in `../claim-runners-and-vocabulary.ts`, which spawns with `sandboxGitEnvironment()` '
    + "-- the file imports no node:child_process, so nothing here can spawn (split of row-claim.ts)",
  "src/row-claim/worktree/worktree-git-readings/git-refs.ts":
    '`git` is passed to an injected `run` the caller hands in, whose default is `defaultRun` in `../../claim-runners-and-vocabulary.ts`, which spawns with `sandboxGitEnvironment()` '
    + "-- the file imports no node:child_process, so nothing here can spawn (split of worktree-git-readings.ts)",
  "src/row-claim/worktree/worktree-git-readings/local-branch.ts":
    '`git` is passed to an injected `run` the caller hands in, whose default is `defaultRun` in `../../claim-runners-and-vocabulary.ts`, which spawns with `sandboxGitEnvironment()` '
    + "-- the file imports no node:child_process, so nothing here can spawn (split of worktree-git-readings.ts)",
  "src/row-claim/worktree/worktree-git-readings/origin-branches.ts":
    '`git` is passed to an injected `run` the caller hands in, whose default is `defaultRun` in `../../claim-runners-and-vocabulary.ts`, which spawns with `sandboxGitEnvironment()` '
    + "-- the file imports no node:child_process, so nothing here can spawn (split of worktree-git-readings.ts)",
  "src/row-claim/worktree/worktree-git-readings/tree-cleanliness.ts":
    '`git` is passed to an injected `run` the caller hands in, whose default is `defaultRun` in `../../claim-runners-and-vocabulary.ts`, which spawns with `sandboxGitEnvironment()` '
    + "-- the file imports no node:child_process, so nothing here can spawn (split of worktree-git-readings.ts)",
  "src/row-claim/worktree/worktree-git-readings/worktree-cap.ts":
    '`git` is passed to an injected `run` the caller hands in, whose default is `defaultRun` in `../../claim-runners-and-vocabulary.ts`, which spawns with `sandboxGitEnvironment()` '
    + "-- the file imports no node:child_process, so nothing here can spawn (split of worktree-git-readings.ts)",
};

/**
 * Files whose `git` calls go ONLY through an injected `run` seam, and which also spawn something else (`systemctl`) through `execFileSync`, so they
 * cannot be exempted above (that exemption needs no child_process import at all). Each says where the scrubbed default is. The test below proves
 * none of them spawns `git` directly.
 */
export const GIT_IS_INJECTED_SEAM: Record<string, string> = {
  "src/prune-worktrees/worktree-git-cli.ts":
    "`git` is passed to an injected `run`; the scrubbed default is `defaultRun` in `src/lib/git/worktree-git.ts`, which spawns with `sandboxGitEnvironment()`; the file imports no node:child_process, so nothing here can spawn (the one file of the prune that asks git)",
  "src/worktree/carry-branch.ts":
    "`git` is passed to an injected `run`; the scrubbed default is `defaultRun` in `src/worktree/carry-branch/command-run.ts`, which spawns with `sandboxGitEnvironment()`; the file imports no node:child_process, so nothing here can spawn",
  "src/worktree/carry-branch/detached-carry.ts":
    "`git` is passed to an injected `run`; the scrubbed default is `defaultRun` in `src/worktree/carry-branch/command-run.ts`, which spawns with `sandboxGitEnvironment()`; the file imports no node:child_process, so nothing here can spawn",
  "src/worktree/carry-branch/scratch-removal.ts":
    "`git` is passed to an injected `run`; the scrubbed default is `defaultRun` in `src/worktree/carry-branch/command-run.ts`, which spawns with `sandboxGitEnvironment()`; the file imports no node:child_process, so nothing here can spawn",
  "src/ticket-mode/reviewer-gate/reviewer-start-async/checkout.ts":
    "`git` is passed to an injected `git`; the scrubbed default is `defaultGitAsync` in `reviewer-gate/reviewer-start-async/real-programs.ts`, which takes off every `GIT_*` as `sandboxGitEnvironment()` does; the file imports no node:child_process, so nothing here can spawn",
  "src/ticket-mode/reviewer-gate/reviewer-start-async/diff.ts":
    "`git` is passed to an injected `git`; the scrubbed default is `defaultGitAsync` in `reviewer-gate/reviewer-start-async/real-programs.ts`, which takes off every `GIT_*` as `sandboxGitEnvironment()` does; the file imports no node:child_process, so nothing here can spawn",
  "src/ticket-mode/reviewer-gate/reviewer-start-async/discard.ts":
    "`git` is passed to an injected `git`; the scrubbed default is `defaultGitAsync` in `reviewer-gate/reviewer-start-async/real-programs.ts`, which takes off every `GIT_*` as `sandboxGitEnvironment()` does; the file imports no node:child_process, so nothing here can spawn",
  "src/ticket-mode/reviewer-gate/reviewer-start-async/removal.ts":
    "`git` is passed to an injected `git`; the scrubbed default is `defaultGitAsync` in `reviewer-gate/reviewer-start-async/real-programs.ts`, which takes off every `GIT_*` as `sandboxGitEnvironment()` does; the file imports no node:child_process, so nothing here can spawn",
};

/**
 * FILES WHOSE SPAWN COMMAND IS NOT A LITERAL AND CANNOT BE SHOWN TO BE GIT -- classified, never silently skipped.
 *
 * A command the file does not show (a parameter, a member read, a template with a substitution) is treated as a possible git spawn, because
 * skipping what cannot be read is the hole this guard exists to close. Most of these are the caller's command (`gh`, `node`, `pnpm`), so
 * the entry names where the value comes from. The verdict stays with the file: an exempted file must not spawn anything that can be git.
 */
export const COMMAND_IS_NOT_GIT: Record<string, string> = {
  "src/ticket-eval/judge/claude-judge.ts": "the command is the host's `claude`, the program `eval run` names, given the environment `offlineEnvironment` built, which holds no `GIT_*` variable; it is not git",
  "src/ticket-eval/run/wall.ts":
    "`spawnSync(BWRAP, ...)` probes for a sandbox: `BWRAP` is one of three absolute paths of `bwrap`, or the name `bwrap`, and it runs `true`",
  "src/row-file/issue-body-and-region-checks/command-run.ts": "the runner of a filing's GitHub calls: every caller hands it to the code host's `argumentsRunOf`, which names `gh`; the one git read of the row file is a literal spawn with its own scrubbed environment",
  "src/break-check/one-run/limited-run.ts": "the command is the test command a repository's `scripts/tests-reaching.ts` names, in its bubblewrap sandbox, or the systemd launcher around it, given the environment `runner.ts` scrubbed with `sandboxGitEnvironment()`; neither is git",
  "src/ticket-mode/reviewer-gate/claude-reviewer-shell.e2e.test.ts": "the command is the reviewer's shell script, `claude-reviewer-shell.sh`, given an environment of its own with no `GIT_*`; the other start is the literal bwrap",
  "src/update-primary/tool-run.ts": "`runTool` refuses any tool but `pnpm` and starts what `pnpmCliInvocation` answers for it; it starts no git",
  "src/update-tool/long-running-restart.ts": "`execService`, the default `exec` of `restartLongRunning`, whose one caller names `systemctl`; it starts no git",
  "src/monitoring/install-program.ts": "`seams.run` is called only with the literals \"docker\", \"sh\", \"ssh-keygen\" and \"systemctl\", `seams.output` with \"ssh\", \"ssh-keygen\" and \"ip\", and the Vector binary the installer has just put at `<dir>/vector.new`; none is git",
  "src/monitoring/refresh.ts": "the default of `RefreshSeams.run` is called only with the literal \"systemctl\" and the Vector binary the installer put at `<dir>/vector`; neither is git",
  "src/monitoring/tunnel.host.test.ts": "a host test nothing runs without ATOMAUT_HOST_TESTS; the one command that is not a literal is a shell script the test itself writes, or /bin/sleep",
  "src/monitoring/vector.host.test.ts": "the command is the Vector binary `ATOMAUT_VECTOR_BIN` names, run as `vector test <file>`; a host test nothing runs without it",
  "src/monitoring/collector-restart-fixture.ts": "the command is the Vector binary `ATOMAUT_VECTOR_BIN` names, run with `--config <file>`, for a host test nothing runs without it; the other command is the literal logger",
  "src/monitoring/idle-connections-fixture.ts": "the command is the Vector binary `ATOMAUT_VECTOR_BIN` names, run with `--config <file>`, for a host test nothing runs without it; the other command is the literal docker",
  "src/install/shell-command/shell-command/login-shell.ts": "the commands are the person's login shell (`$SHELL`, run as `-lic 'type agent-org'` or `-n <file>`), which is a shell and never git",
  "src/compile-cache/nodes-in-use.ts": "`askVersion` runs `<path> --version` only on a path whose basename is `node`: a PATH or install directory joined with it, an ExecStart word of that name, or a `/proc/<pid>/exe` link that points at one; never git",
  "src/host-kernel/host-kernel-program.ts": "the privileged command is REBOOT_ARGV (sudo systemctl reboot), compared by value in `host-kernel/drained-reboot.ts` before the spawn; the other argv literals are systemctl",
  "src/host/host-pnpm.ts": "the command is a PATH entry joined with \"pnpm\", so its basename is always pnpm",
  "src/suite-slots/suite-slot-hold-program/own-priority.ts": "`ionice` is the PATH entry `requiredTools` found by that name; never git",
  "src/plugins/programs/program-thread-worker.ts": "starts, on a thread of its own, the program `execAsync` of `real-seams.ts` asks for, in the environment that file built: the same programs as that file's, never git",
  "src/plugins/programs/real-seams.ts": "`realExec` (moved out of `active.ts` in A11-160) runs the program a bundled plugin asks for through its deps: the Linear plugin's `security` (the Keychain) and `claude` (its MCP); never git",
  "src/install/programs/plugin-install.ts": "`runProgram` is called only with the literals \"claude\" (plugin marketplace and install) and \"gh\" (repo view): every deps.run call in plugin-install.ts names one of them",
  "src/install/service/command-runs.ts": "the seam's default is only called with the literals launchctl, systemctl, systemd-analyze or tailscale",
  "src/messaging/asks/ask-ceo-program.ts": "pnpmCliInvocation returns process.execPath, a PATH file named pnpm, or corepack, and throws otherwise; never git",
  "src/prompt-session/reviewer-repoint/tree-dependencies.ts": "the one spawn is what `pnpmCliInvocation` answers: process.execPath, a PATH file named pnpm, or corepack, and it throws otherwise; never git",
  "src/ticket-mode/capture-command/real-dependencies.ts": "`spawn`'s command is always process.execPath (node), running this checkout's own src/bin.ts with ticket:serve or ticket:ui; never git",
  "src/ticket-mode/jobserver/leased-command/interrupted-command.ts": "`budget run` runs the caller's own command with the caller's own environment, as a shell would; scrubbing `GIT_*` would change what the caller asked for",
  "src/ticket-mode/remote-access/pair-command.ts":"the command is the bun binary findBun returns: bunHomePath, or a PATH entry joined with bun",
  "src/ticket-mode/pool/pool-herdr.ts": "herdrServerCommand returns only the literals herdr or systemd-run, and the other execFile is the literal herdr",
  "src/ticket-mode/ticket-process/machine.ts": "`run`'s program is typed as the literals systemctl and systemd-run; never git",
  "src/ticket-mode/ticket-process/supervise-main.ts": "a ticket process's own command, given an environment built from PATH, HOME, LANG and the names its start asked for, so no `GIT_*` reaches it unasked (HEY-261)",
  "src/packaging/host-project/keyed-tree-pnpm-store.e2e.test.ts": "the command is node_modules/.bin/tool in a scratch tree the test writes itself, a shim script and never git",
  "src/agent-tool-update/host-seams.ts": "`run(program)` is called only with \"codex\", a file under the home's .local/bin, \"claude\", \"curl\" or \"herdr\" (hostSeams, and the tests that inject runProgram); none is git",
  "src/ticket-mode/remote-access/remote-process-runs.ts": "the command is always ssh: both argv builders of remote.ts, its one caller, begin with \"ssh\"",
  "src/gh-ledger/hourly-callers.e2e.test.ts": "argv[0] is process.execPath: the argv array is built from process.execPath on the line before the spawn",
  "src/test-host/private-temporary.e2e.test.ts": "RSTEST is the node_modules/.bin/rstest that findRstest locates, never git",
  "src/lib/walk-scope/allowlists-and-refusal.ts": "the match is the word spawn inside a string literal describing ChildProcess, not a call",
  "src/packaging/live-default-seams/live-default-seams.test.ts": "the match is inside the FIXTURE_SCRIPT template string, not a call",
  "src/packaging/source-guards/no-npm-spawn.test.ts": "the matches are spawn-shaped text inside fixture strings, not calls",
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
  "src/board-document/pdf/pdf-edition.ts": "the Chrome path is BOARD_DOCUMENT_CHROME when the operator sets it (checked only for existence), else a fixed candidate list; a git path there would run as the browser",
  "src/codex-drift/ask-codex.ts": "the daemon program is the path codex app-server daemon reports for its own managed binary, run as reported; it is codex's own output, not a git spawn",
  "src/ticket-mode/fleet-boxes/read.ts": "the fleet client is `tickets.fleetCommand`, the argv the operator names in the host file (`fleet` by default), run with `status --json`; scrubbing GIT_* from it would change the client's own environment",
  "src/ticket-mode/fleet-trial-waits/call.ts": "the fleet client is `tickets.fleetCommand`, the argv the operator names in the host file (`fleet` by default), run with `trial ...`; scrubbing GIT_* from it would change the client's own environment",
  "src/ticket-mode/wait-on/wait-read/fleet-client.ts": "the fleet job service's client is `tickets.fleetCommand`, the argv the operator names in the host file (`fleet` by default); scrubbing GIT_* from it would change the client's own environment",
  "src/suite-slots/suite-slots-program/run-as-is.ts": "`runAsIs` runs the caller's own command as it is, such as the argv the operator types after `run -- ` or `low -- `; scrubbing it would change the operator's own environment",
};
