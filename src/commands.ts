// @ts-check
import type { Command } from "./commands.types.ts";

/**
 * This file has NO top-level await and only type imports, so `require()` can load it synchronously.
 */

/**
 * The program a bundled plugin brings, as a path from `src/`. It is built, never written as a literal: `check:changed` reads a relative path in a string
 * that resolves to a file as an import, and about 990 tests load this table, so a literal here would put every plugin program behind each of them.
 * @param plugin the plugin's directory name under `plugins/`.
 * @param file the program's file name inside that plugin.
 * @returns the program's path from `src/`.
 */
function pluginProgram(plugin: string, file: string): string {
  return `../plugins/${plugin}/${file}`;
}

/**
 * Every command, once: the program it runs, what it does, and the arguments it adds before the caller's own.
 * A command takes the name the project's `package.json` script used, so a project moving to `pnpm exec agent-org <name>` changes only the program's path.
 * A name that is not here is refused by name, never answered by running something.
 */
export const COMMAND_TABLE = {
  "agent-tool:update": { program: "commands/agents/agent-tool-update-cli.ts", description: "Update Codex and Claude Code together, prove both start, and go back if either fails" },
  "board:document": { program: "commands/board/board-document-cli.ts", description: "Write the board's PDF from the data the daily report reads" },
  "board:liveness": { program: "commands/board/board-schedule-liveness-cli.ts", description: "Say whether the board report's schedule still runs, and comment once if it does not" },
  "board:record": { program: "board/board-record.ts", description: "Write an achievement record, refusing one that would replace another" },
  "board:report": { program: "commands/board/board-report-cli.ts", description: "Write the daily board report from GitHub and git" },
  "board:settle": { program: "commands/settle-closed-rows-cli.ts", description: "Settle every closed row the board still shows as live" },
  "board:summary-check": { program: "commands/board/board-summary-check-cli.ts", description: "Check that today's hand-written board summary exists" },
  "break-check": { program: "commands/break-check-cli.ts", description: "Break each changed line on purpose, and print the faults that no test caught" },
  "branches:inventory": { program: "commands/worktree/branch-inventory-report-cli.ts", description: "List every remote branch with no open pull request, with its commits" },
  "budget": { program: "commands/ticket-mode/jobserver/budget-cli.ts", description: "Say how many parallel jobs and how much memory this caller may use now, and lease them" },
  "branches:stranded": { program: "commands/worktree/stranded-branches-cli.ts", description: "Find pushed branches with no open pull request" },
  "chairman:reply": { program: "messaging/replies/reply-cli.ts", description: "Send the chairman a reply through the configured messaging provider" },
  "command:check": { program: "install/shell-command-cli.ts", description: "Check that the shell's `atomaut` is the installed tool (`--fix` replaces what is not)" },
  "doctor": { program: "install/doctor.ts", description: "Check this install, and give the fix for each thing that fails" },
  "dora": { program: "commands/readings/dora-cli.ts", description: "Show the four DORA metrics for each repository" },
  "errors": { program: "commands/mcp/errors-cli.ts", description: "List the units that failed or restarted, and the errors that repeat" },
  "retro": { program: "commands/mcp/retro-cli.ts", description: "Show the board's retrospective for a period" },
  "fleet:batch-now": { program: "commands/readings/fleet-gated-nightly-cli.ts", description: "Gather the open fleet-gated rows and wake the orchestrator to run them" },
  "herdr-move:transcript": { program: "commands/install/herdr/herdr-move-transcript-cli.ts", description: "Write what `start herdr --move` prints on macOS, from a stand-in Mac" },
  "herdr-upkeep:rows": { program: "commands/install/herdr-upkeep/herdr-upkeep-rows-cli.ts", description: "Write doctor's herdr plugin row before and after upkeep, from a stand-in" },
  "herdr:restart-check": { program: "commands/install/herdr/herdr-restart-check-cli.ts", description: "Restart a scratch herdr and record whether the board resumes its runs" },
  "host:check": { program: "commands/host-units-cli.ts", description: "Compare the systemd units this version ships with the ones this host runs" },
  "host:install": { program: "commands/host-units-cli.ts", fixedArguments: ["--install"], description: "Install the systemd units this version ships" },
  "hygiene:report": { program: "commands/host/control-plane-hygiene-cli.ts", description: "Print the control plane's hygiene numbers, measured now" },
  "interrupt:session": { program: "sessions/interrupt-session.ts", description: "Send Escape to the liaison session, and to no other" },
  "machinery:flag": { program: "commands/flags/machinery-flag-cli.ts", description: "Turn a machinery flag on or off, or list them" },
  "mcp": { program: "commands/mcp/server-cli.ts", description: "Serve this machine's board to an AI agent as MCP tools, over stdio" },
  "messaging:chats": { program: "messaging/chats.ts", description: "List the chats the listener has seen" },
  "messaging:check": { program: "messaging/selftest/check.ts", description: "Check the messaging configuration and that its secret files are safe" },
  "messaging:listen": { program: "messaging/listen.ts", description: "Run the listener that receives the chairman's messages" },
  "messaging:pair": { program: "messaging/providers/pair.ts", description: "Pair the chairman's account with the configured messaging provider" },
  "messaging:selftest": { program: "commands/messaging/selftest/selftest-cli.ts", description: "Send one made-up message through the whole messaging path and judge the result" },
  "messaging:watch": { program: "messaging/watch.ts", description: "Send the chairman what is new since the last run" },
  "onboard": { program: "commands/install/onboard-cli.ts", description: "Set this machine up to run atomaut" },
  "onboard:herdr-check": { program: "commands/install/herdr/herdr-scratch-cli.ts", description: "Run onboard's herdr step on a scratch machine that has no herdr" },
  "onboard:transcript": { program: "commands/install/onboard/onboard-transcript-cli.ts", description: "Write onboard's whole flow for Linux and macOS, changing nothing on this machine" },
  "order:verify": { program: "ownership/order-verify.ts", description: "Check that the gate really sent an order, by its wake id" },
  "plugin": { program: "commands/plugins/cli-cli.ts", description: "List, install, enable, disable, uninstall and configure plugins" },
  "pr:edit": { program: "commands/pulls/pr-open-cli.ts", fixedArguments: ["edit"], description: "Edit a pull request after checking its description" },
  "pr:hold": { program: "commands/pulls/pr-hold-cli.ts", description: "Put a hold on a pull request" },
  "pr:open": { program: "commands/pulls/pr-open-cli.ts", fixedArguments: ["create"], modes: ["edit"], description: "Open a pull request after checking its description" },
  "pr:release": { program: "commands/pulls/pr-hold-cli.ts", fixedArguments: ["--release"], description: "Release the hold on a pull request" },
  "primary:mark": { program: "checkout/mark-primary-checkout.ts", description: "Mark this checkout as the primary one, or say whether it is" },
  "primary:update": { program: "update-primary.ts", description: "Move the primary checkout to the newest `main`, and reinstall and rebuild it" },
  "process": { program: "commands/ticket-mode/ticket-process/command-cli.ts", description: "Start, list, log, restart and stop a ticket's long-running processes" },
  "prompt:session": { program: "sessions/prompt-session.ts", description: "Send a prompt to a session by its label, from an argument or stdin" },
  "queue:table": { program: "commands/queue/queue-table-cli.ts", description: "Show the pipeline: trunk, open pull requests, stalled work, red checks and this host" },
  "ready:audit": { program: "commands/queue/ready-label-audit-cli.ts", description: "Check the tracker's ready label for contradictions, leftovers and rows missing from the board" },
  "reading:put": { program: "commands/ticket-mode/readings/put-cli.ts", description: "Give the board a reading that was built on this host" },
  "rescue:hunk": { program: "commands/worktree/rescue-hunk-cli.ts", description: "Take one file's change from a stranded branch without undoing newer work on `main`" },
  "row-claim": { program: "row-claim.ts", description: "Check, claim or decline a tracker row by its labels" },
  "session:claim": { program: "commands/claims/session-claim-cli.ts", description: "Claim this checkout for your own interactive session" },
  "row-file": { program: "commands/row-file-cli.ts", description: "File a backlog row, refusing one with a missing section or a wrong label" },
  "ruling:record": { program: "commands/decisions/ruling-record-cli.ts", description: "Record a ruling in this host's state directory" },
  "spawn:cycles": { program: "commands/wake-cli.ts", fixedArguments: ["--cycles"], description: "Print how many clean spawn cycles have run in a row, and the ledger's last line" },
  "start": { program: "install/service/service-cli.ts", fixedArguments: ["start"], description: "Start an atomaut service, and register it to start at login" },
  "state:path": { program: "commands/ticks/state-path-cli.ts", description: "Print where one state entry is kept on this host" },
  "status": { program: "install/service/service-cli.ts", fixedArguments: ["status"], description: "Say whether an atomaut service is registered and running" },
  "stop": { program: "install/service/service-cli.ts", fixedArguments: ["stop"], description: "Stop an atomaut service" },
  "stash:whose": { program: "commands/worktree/stash-whose-cli.ts", description: "List every git stash with the branch it was made on" },
  "survey": { program: "readings/survey.ts", description: "Run several small reads in one call" },
  "ticket:capture": { program: "commands/ticket-mode/capture-cli.ts", description: "Capture one page of the board as a PNG, from a throwaway instance" },
  "ticket:card": { program: "commands/ticket-mode/card-cli.ts", description: "Print the status and line the board shows on a ticket's card" },
  "ticket:checks": { program: "commands/ticket-mode/checks-cli.ts", description: "Print how a ticket's after-merge checks stand" },
  "ticket:hook": { program: "commands/ticket-mode/hook-cli.ts", description: "Run the hook that every ticket worker works under" },
  "ticket:page-reports": { program: "commands/ticket-mode/page-reports-cli.ts", description: "Print what pages left open on the board showed through the last update" },
  "ticket:pair": { program: "commands/ticket-mode/pair-cli.ts", description: "Print the codes that pair a new device with the board and the worker terminal" },
  "ticket:paperwork": { program: "ticket-mode/paperwork-command.ts", description: "Print what a pull request's paperwork is missing, as JSON" },
  "ticket:plant-failure": { program: "commands/ticket-mode/plant-failure-cli.ts", description: "Make one harmless service fail, check that `errors` lists it, and remove it" },
  "ticket:pull-now": { program: "commands/ticket-mode/pull-now-cli.ts", description: "Print a pull request's current head and description, as JSON" },
  "ticket:queue-export": { program: "commands/ticket-mode/queue-store/export-cli.ts", description: "Write the board's queue to `queue.json`, for a release from before the database" },
  "ticket:remote-info": { program: "commands/ticket-mode/remote-info-cli.ts", description: "Print this instance's port, key and terminal address, for another machine's board page" },
  "ticket:review": { program: "commands/ticket-mode/review-cli.ts", description: "Start the reviewer for one pull request now" },
  "ticket:search-hook": { program: "commands/ticket-mode/search-hook-cli.ts", description: "Refuse a pull request reviewer's search over every worktree or cache" },
  "ticket:review-local": { program: "ticket-mode/local-review-command.ts", description: "Review a ticket worker's commits before the pull request opens" },
  "ticket:serve": { program: "commands/ticket-mode/server-cli.ts", description: "Run the board's instance: the queue, the workers and their API" },
  "ticket:stack-live-check": { program: pluginProgram("github", "stack-live-check-cli.ts"), description: "Prove on GitHub that a stacked pull request is retargeted before its base merges" },
  "ticket:ui": { program: "commands/ticket-mode/ui-server-cli.ts", description: "Serve the board's page" },
  "ticket:ui-served": { program: "commands/ticket-mode/ui-served-cli.ts", description: "Say which build of the board's page is being served" },
  "ticket:watchdog": { program: "commands/ticket-mode/watchdog-cli.ts", description: "Restart the board's instance when it has stalled" },
  "ticket:worktree": { program: "commands/ticket-mode/worktree-cli.ts", description: "Make a ticket worker's worktree in the repository it chose" },
  "tool:check": { program: "install/host-tool-cli.ts", description: "Check that the host file names the installed version (`--fix` corrects it)" },
  "trace": { program: "commands/trace/trace-cli.ts", description: "Show every model turn, wake and GitHub event of one row, in order" },
  "tracker:comment": { program: "tracker-comment.ts", description: "Read or edit a tracker comment safely" },
  "update": { program: "commands/install/update-cli.ts", description: "Move this install to the newest release, and restart its services" },
  "voice:enrol": { program: pluginProgram("voice", "enrolment/enrol-command.ts"), description: "Record a voice, so the voice listener can recognise it" },
  "wakes:per-row": { program: "commands/readings/wakes-per-row-cli.ts", description: "Show how many model turns each merged row took, and their size" },
  "work:gate": { program: "work-gate.ts", description: "Say whether any session has work, one wake order per line" },
  "work:profile": { program: "commands/worker-profile-cli.ts", description: "Say which model and effort a wake order should get" },
  "work:tick": { program: "work-tick.ts", description: "Run one tick of the org: ask the gate, and deliver its orders" },
  "work:wake": { program: "commands/wake-cli.ts", description: "Deliver the gate's orders to the sessions that can take them" },
  "worker:state": { program: "commands/agents/worker-state-cli.ts", description: "Record what a worker's turn ended on: waiting for CI or review, done or blocked" },
  "worker:stop-hook": { program: "commands/agents/worker-stop-hook-cli.ts", description: "Run the hook that stops a worker ending its turn with nothing declared" },
  "workflow:liveness": { program: "commands/ci/workflow-run-liveness-cli.ts", description: "Check that CI ran before a commit reached `main`" },
  "worktree:stamp": { program: "worktree/worktree-owner.ts", fixedArguments: ["--stamp"], description: "Record which session owns a worktree" },
  "worktree:whose": { program: "worktree/worktree-owner.ts", description: "Print which session owns a worktree" },
  "worktrees:prune": { program: "prune-worktrees.ts", description: "List the worktrees that are clean and fully merged, and the others (`--apply` removes the merged ones)" },
  "acceptance-commands": { program: "commands/specs/acceptance-commands-cli.ts", description: "Run the acceptance commands a pull request states, and report what ran" },
  "arm-pr": { program: "pulls/arm-pr.ts", description: "Turn on auto-merge for one pull request, unless it is held" },
  "auto-arm-sweep": { program: "pulls/auto-arm-sweep.ts", description: "Turn on auto-merge for open pull requests that never had it" },
  "board-discussion": { program: "commands/board/board-discussion-cli.ts", description: "Say whether today's board edition exists as a Discussion" },
  "board-snapshot": { program: "commands/board/board-snapshot-cli.ts", description: "Save every Project item, so a bad change to the board can be undone" },
  "carry-branch": { program: "commands/worktree/carry-branch-cli.ts", description: "Merge `main` into a stalled agent branch and push it, without checking the branch out" },
  "changed-files": { program: "commands/lib/changed-files-cli.ts", description: "List the paths a range changed, with both sides of a rename" },
  "close-rows-for-merged-pr": { program: "commands/close-rows-for-merged-pr-cli.ts", description: "Close the issues a merged pull request declared" },
  "close-rows-sweep": { program: "commands/close-rows-sweep-cli.ts", description: "Close the rows declared by every pull request merged in a period" },
  "ci-health-liveness": { program: "commands/ci/ci-health-liveness-cli.ts", description: "Say whether each project's CI health workflow still runs on its schedule" },
  "closes-mismatch-check": { program: "closes-mismatch-check.ts", description: "Refuse a pull request whose `Closes` line differs from what GitHub will close" },
  "gate-snapshot-read": { program: "ticks/gate-snapshot-read.ts", description: "Show what the gate last stored of the pull requests, rows and board, and how old it is" },
  "hand-fix-ledger": { program: "commands/failures/hand-fix-ledger-cli.ts", description: "Count the fixes on `main` that a person's session made and the org should have" },
  "headless-pilot": { program: "commands/trace/headless-pilot-cli.ts", description: "Measure what one row costs a headless agent, on a worktree that is thrown away" },
  "merge-guard": { program: "commands/pulls/merge-guard-cli.ts", description: "Say whether a pull request's checks really ran and passed" },
  "merge-queue": { program: "commands/pulls/merge-queue-cli.ts", description: "Refuse any way onto `main` other than the merge queue" },
  "org-retro": { program: "commands/org-retro-cli.ts", description: "Show the org's last 24 hours as numbers" },
  "org-watch": { program: "commands/org-watch-cli.ts", description: "Run the org's hourly watch (`--weekly` prints the cost table)" },
  "outside-nightly": { program: "commands/outside/outside-nightly-cli.ts", description: "Run a project's nightly org jobs from outside the project" },
  "outside-reports": { program: "commands/outside/outside-reports-cli.ts", description: "Run one of a project's weekly reports from outside the project" },
  "outside-trunk": { program: "commands/outside/outside-trunk-cli.ts", description: "Run a project's trunk jobs from outside the project" },
  "owned-path-signoff": { program: "commands/ownership/owned-path-signoff-cli.ts", description: "Check that a pull request touching an owned path states the facts it must" },
  "parent-recheck-summary": { program: "commands/queue/parent-recheck-summary-cli.ts", description: "Print the failing tests of a test log by name" },
  "prune-compile-cache": { program: "compile-cache/command.ts", description: "Keep Node's shared compile cache within its limit (lists only, without `--timer`)" },
  "prune-tmp": { program: "prune-tmp.ts", description: "List what this host left in `/tmp` and nothing uses any more (`--apply` removes it)" },
  "queue-stalled": { program: "queue/queue-stalled.ts", description: "Name the armed, green pull requests that can never merge" },
  "reconstitution-drill": { program: "commands/readings/reconstitution-drill-cli.ts", description: "Rebuild each agent's first message from a fresh clone, as a recovery drill" },
  "row-reachability": { program: "row-reachability.ts", description: "Say whether a row can be started, from the tree and not from its label" },
  "token-audit": { program: "commands/accounts/token-audit-cli.ts", description: "Show what the org spent, from its own transcripts" },
  "trunk-revert-guard": { program: "commands/trunk/trunk-revert-guard-cli.ts", description: "Refuse a merge that silently deletes earlier work from `main`" },
  "trunk-sweep": { program: "commands/trunk/trunk-sweep-cli.ts", description: "Check `main` for a gate failure that no event reported" },
  "update-tool": { program: "update-tool.ts", description: "Move the host's tool checkout to the newest release tag" },
} satisfies Readonly<Record<string, Command>>;

const ENTRIES: ReadonlyArray<[string, Command]> = Object.entries(COMMAND_TABLE);

/** Command name -> the program it runs: under `src/`, or a bundled plugin's (`pluginProgram`). */
export const COMMANDS = Object.fromEntries(ENTRIES.map(([name, { program }]) => [name, program])) as Readonly<Record<keyof typeof COMMAND_TABLE, string>>;

/** Command name -> the arguments it adds before the caller's own, for the commands that add any. */
export const FIXED_ARGS: Readonly<Record<string, readonly string[]>> = Object.fromEntries(
  ENTRIES.flatMap(([name, { fixedArguments }]) => (fixedArguments === undefined ? [] : [[name, fixedArguments]])),
);

/** Command name -> the words a caller may give first in place of the fixed arguments, for the commands that take any. */
export const MODES: Readonly<Record<string, readonly string[]>> = Object.fromEntries(
  ENTRIES.flatMap(([name, { modes }]) => (modes === undefined ? [] : [[name, modes]])),
);

/**
 * The arguments the table supplies before the caller's: none when the caller's `first` argument is one of the command's `modes`, else `fixed`.
 * @param first the caller's first argument
 * @param fixed the command's fixed arguments
 * @param modes the words that take their place
 */
export function fixedArgumentsBefore(first: string | undefined, fixed: readonly string[] = [], modes: readonly string[] = []): readonly string[] {
  return first !== undefined && modes.includes(first) ? [] : fixed;
}

/** Command name -> what it does, in one line, as `atomaut --help` prints it. */
export const DESCRIPTIONS: Readonly<Record<string, string>> = Object.fromEntries(ENTRIES.map(([name, { description }]) => [name, description]));
