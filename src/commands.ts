// @ts-check
// #3068: THE COMMAND TABLE -- what `atomaut <command>` runs. DATA, one table, read by `bin.ts` to dispatch and by
// `acceptance-commands.ts` (a11ign/a11ign#3063) to resolve a project script `atomaut <command>` to the program it runs.
// So this file is plain ESM with NO top-level await and NO import, which lets `require()` load it synchronously (3063 does).
//
// A command is the name a project's `package.json` script used (`pr:open`, `board:settle`, `row-file`), so moving a project from
// `node packages/agent-org/src/x.mjs` to `pnpm exec agent-org <name>` changes the program's path and nothing else. A program no script named
// is reachable under its file's name (`merge-guard`), so a workflow can call it the same way. `packaging/bin-commands.test.ts` pins that every
// program whose header says `// command:` is here or in `INTERNAL` with its reason, and that every entry names a file.
//
// NO DEFAULT COMMAND: a name that is not here is REFUSED by name, with this list, never answered by running something.

/**
 * The program a bundled plugin brings, as a path from `src/` (A11-160). It is built, never written as a literal, on purpose (HEY-237): `check:changed` reads a relative path in a string
 * that resolves to a file as an import, and about 990 tests load this table, so a literal here put every plugin program behind each of them.
 * @param plugin the plugin's directory name under `plugins/`.
 * @param file the program's file name inside that plugin.
 * @returns the program's path from `src/`.
 */
function pluginProgram(plugin: string, file: string): string {
  return `../plugins/${plugin}/${file}`;
}

/** Command name -> the program it runs: under `src/`, or a bundled plugin's (`pluginProgram`, A11-160). */
export const COMMANDS = {
  "agent-tool:update": "agent-tool-update.ts",
  "board:document": "board-document.ts",
  "board:liveness": "board-schedule-liveness.ts",
  "board:record": "board-record.ts",
  "board:report": "board-report.ts",
  "board:settle": "settle-closed-rows.ts",
  "board:summary-check": "board-summary-check.ts",
  "branches:inventory": "branch-inventory-report.ts",
  "budget": "ticket-mode/jobserver/budget-command.ts",
  "branches:stranded": "stranded-branches.ts",
  "chairman:reply": "messaging/reply-cli.ts",
  "command:check": "install/shell-command-cli.ts",
  "doctor": "install/doctor.ts",
  "dora": "dora.ts",
  "errors": "mcp/errors-command.ts",
  "fleet:batch-now": "fleet-gated-nightly.ts",
  "herdr-move:transcript": "install/herdr-move-transcript.ts",
  "herdr-upkeep:rows": "install/herdr-upkeep-rows.ts",
  "herdr:restart-check": "install/herdr-restart-check.ts",
  "host:check": "host-units.ts",
  "host:install": "host-units.ts",
  "hygiene:report": "control-plane-hygiene.ts",
  "interrupt:session": "interrupt-session.ts",
  "machinery:flag": "machinery-flag.ts",
  "mcp": "mcp/server.ts",
  "messaging:chats": "messaging/chats.ts",
  "messaging:check": "messaging/check.ts",
  "messaging:listen": "messaging/listen.ts",
  "messaging:pair": "messaging/pair.ts",
  "messaging:selftest": "messaging/selftest.ts",
  "messaging:watch": "messaging/watch.ts",
  "onboard": "install/onboard.ts",
  "onboard:herdr-check": "install/herdr-scratch.ts",
  "onboard:transcript": "install/onboard-transcript.ts",
  "order:verify": "order-verify.ts",
  "plugin": "plugins/cli.ts",
  "pr:edit": "pr-open.ts",
  "pr:hold": "pr-hold.ts",
  "pr:open": "pr-open.ts",
  "pr:release": "pr-hold.ts",
  "primary:mark": "mark-primary-checkout.ts",
  "primary:update": "update-primary.ts",
  "process": "ticket-mode/ticket-process/command.ts",
  "prompt:session": "prompt-session.ts",
  "queue:table": "queue-table.ts",
  "ready:audit": "ready-label-audit.ts",
  "reading:put": "ticket-mode/readings/put-command.ts",
  "rescue:hunk": "rescue-hunk.ts",
  "row-claim": "row-claim.ts",
  "session:claim": "claims/session-claim.ts",
  "row-file": "row-file.ts",
  "ruling:record": "ruling-record.ts",
  "spawn:cycles": "wake.ts",
  "start": "install/service-cli.ts",
  "state:path": "state-path-command.ts",
  "status": "install/service-cli.ts",
  "stop": "install/service-cli.ts",
  "stash:whose": "stash-whose.ts",
  "survey": "survey.ts",
  "ticket:capture": "ticket-mode/capture-command.ts",
  "ticket:card": "ticket-mode/card-command.ts",
  "ticket:checks": "ticket-mode/checks-command.ts",
  "ticket:hook": "ticket-mode/hook.ts",
  "ticket:page-reports": "ticket-mode/page-reports-command.ts",
  "ticket:pair": "ticket-mode/pair-command.ts",
  "ticket:pull-now": "ticket-mode/pull-now-command.ts",
  "ticket:queue-export": "ticket-mode/queue-store/export-command.ts",
  "ticket:remote-info": "ticket-mode/remote-info-command.ts",
  "ticket:review": "ticket-mode/review-command.ts",
  "ticket:review-local": "ticket-mode/local-review-command.ts",
  "ticket:serve": "ticket-mode/server.ts",
  "ticket:stack-live-check": pluginProgram("github", "stack-live-check-command.ts"),
  "ticket:ui": "ticket-mode/ui-server.ts",
  "ticket:ui-served": "ticket-mode/ui-served-command.ts",
  "ticket:watchdog": "ticket-mode/watchdog.ts",
  "ticket:worktree": "ticket-mode/worktree-command.ts",
  "trace": "trace/trace.ts",
  "tracker:comment": "tracker-comment.ts",
  "update": "install/update.ts",
  "voice:enrol": pluginProgram("voice", "enrol-command.ts"),
  "wakes:per-row": "wakes-per-row.ts",
  "work:gate": "work-gate.ts",
  "work:profile": "worker-profile.ts",
  "work:tick": "work-tick.ts",
  "work:wake": "wake.ts",
  "worker:state": "worker-state.ts",
  "worker:stop-hook": "worker-stop-hook.ts",
  "workflow:liveness": "workflow-run-liveness.ts",
  "worktree:stamp": "worktree-owner.ts",
  "worktree:whose": "worktree-owner.ts",
  "worktrees:prune": "prune-worktrees.ts",
  // Reachable by file name: no project script has ever named these.
  "acceptance-commands": "acceptance-commands.ts",
  "arm-pr": "arm-pr.ts",
  "auto-arm-sweep": "auto-arm-sweep.ts",
  "board-discussion": "board-discussion.ts",
  "board-snapshot": "board-snapshot.ts",
  "carry-branch": "carry-branch.ts",
  "changed-files": "lib/changed-files.ts",
  "close-rows-for-merged-pr": "close-rows-for-merged-pr.ts",
  "close-rows-sweep": "close-rows-sweep.ts",
  "closes-mismatch-check": "closes-mismatch-check.ts",
  "gate-snapshot-read": "gate-snapshot-read.ts",
  "hand-fix-ledger": "hand-fix-ledger.ts",
  "merge-guard": "merge-guard.ts",
  "merge-queue": "merge-queue.ts",
  "org-retro": "org-retro.ts",
  "org-watch": "org-watch.ts",
  "outside-nightly": "outside-nightly.ts",
  "outside-reports": "outside-reports.ts",
  "outside-trunk": "outside-trunk.ts",
  "owned-path-signoff": "owned-path-signoff.ts",
  "parent-recheck-summary": "parent-recheck-summary.ts",
  "prune-compile-cache": "compile-cache/command.ts",
  "prune-tmp": "prune-tmp.ts",
  "queue-stalled": "queue-stalled.ts",
  "reconstitution-drill": "reconstitution-drill.ts",
  "row-reachability": "row-reachability.ts",
  "shadow-window": "shadow-window.ts",
  "token-audit": "token-audit.ts",
  "trunk-revert-guard": "trunk-revert-guard.ts",
  "trunk-sweep": "trunk-sweep.ts",
  "update-tool": "update-tool.ts",
};

/**
 * Arguments a command adds BEFORE the caller's own: the project scripts that ran one program in several modes
 * (`host:check` and `host:install` are `host-units.ts` and `host-units.ts --install`).
 * @type {Readonly<Record<string, readonly string[]>>}
 */
export const FIXED_ARGS: Readonly<Record<string, readonly string[]>> = {
  "spawn:cycles": ["--cycles"],
  "host:install": ["--install"],
  "pr:release": ["--release"],
  "pr:open": ["create"],
  "pr:edit": ["edit"],
  "start": ["start"],
  "status": ["status"],
  "stop": ["stop"],
  "worktree:stamp": ["--stamp"],
};

/**
 * Programs whose header says `// command:` but is not one: each is IMPORTED by other programs, never run, and its header says so. A program
 * is listed with the reason, and a program that is neither here nor in `COMMANDS` fails `packaging/bin-commands.test.ts`.
 * @type {Readonly<Record<string, string>>}
 */
export const INTERNAL: Readonly<Record<string, string>> = {
  "branch-inventory.ts": "the pure half of the branch inventory (classification); `branch-inventory-report.ts` runs it",
  "review/review-verdict.ts": "the one parser for a review verdict comment, imported by the programs that read verdicts",
  "waiting-condition.ts": "the one reader of \"this row is waiting on something\", imported by the gate",
};
