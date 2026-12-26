// @ts-check
/**
 * This file has NO top-level await and NO import, so `require()` can load it synchronously.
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
 * Command name -> the program it runs: under `src/`, or a bundled plugin's (`pluginProgram`).
 * A command takes the name the project's `package.json` script used, so a project moving to `pnpm exec agent-org <name>` changes only the program's path.
 * A name that is not here is refused by name, never answered by running something.
 */
export const COMMANDS = {
  "agent-tool:update": "commands/agents/agent-tool-update-cli.ts",
  "board:document": "commands/board/board-document-cli.ts",
  "board:liveness": "commands/board/board-schedule-liveness-cli.ts",
  "board:record": "board/board-record.ts",
  "board:report": "commands/board/board-report-cli.ts",
  "board:settle": "commands/settle-closed-rows-cli.ts",
  "board:summary-check": "commands/board/board-summary-check-cli.ts",
  "break-check": "commands/break-check-cli.ts",
  "branches:inventory": "commands/worktree/branch-inventory-report-cli.ts",
  "budget": "commands/ticket-mode/jobserver/budget-cli.ts",
  "branches:stranded": "commands/worktree/stranded-branches-cli.ts",
  "chairman:reply": "messaging/replies/reply-cli.ts",
  "command:check": "install/shell-command-cli.ts",
  "doctor": "install/doctor.ts",
  "dora": "commands/readings/dora-cli.ts",
  "errors": "commands/mcp/errors-cli.ts",
  "retro": "commands/mcp/retro-cli.ts",
  "fleet:batch-now": "commands/readings/fleet-gated-nightly-cli.ts",
  "herdr-move:transcript": "commands/install/herdr/herdr-move-transcript-cli.ts",
  "herdr-upkeep:rows": "commands/install/herdr-upkeep/herdr-upkeep-rows-cli.ts",
  "herdr:restart-check": "commands/install/herdr/herdr-restart-check-cli.ts",
  "host:check": "commands/host-units-cli.ts",
  "host:install": "commands/host-units-cli.ts",
  "hygiene:report": "commands/host/control-plane-hygiene-cli.ts",
  "interrupt:session": "sessions/interrupt-session.ts",
  "machinery:flag": "commands/flags/machinery-flag-cli.ts",
  "mcp": "commands/mcp/server-cli.ts",
  "messaging:chats": "messaging/chats.ts",
  "messaging:check": "messaging/selftest/check.ts",
  "messaging:listen": "messaging/listen.ts",
  "messaging:pair": "messaging/providers/pair.ts",
  "messaging:selftest": "commands/messaging/selftest/selftest-cli.ts",
  "messaging:watch": "messaging/watch.ts",
  "onboard": "commands/install/onboard-cli.ts",
  "onboard:herdr-check": "commands/install/herdr/herdr-scratch-cli.ts",
  "onboard:transcript": "commands/install/onboard/onboard-transcript-cli.ts",
  "order:verify": "ownership/order-verify.ts",
  "plugin": "commands/plugins/cli-cli.ts",
  "pr:edit": "commands/pulls/pr-open-cli.ts",
  "pr:hold": "commands/pulls/pr-hold-cli.ts",
  "pr:open": "commands/pulls/pr-open-cli.ts",
  "pr:release": "commands/pulls/pr-hold-cli.ts",
  "primary:mark": "checkout/mark-primary-checkout.ts",
  "primary:update": "update-primary.ts",
  "process": "commands/ticket-mode/ticket-process/command-cli.ts",
  "prompt:session": "sessions/prompt-session.ts",
  "queue:table": "commands/queue/queue-table-cli.ts",
  "ready:audit": "commands/queue/ready-label-audit-cli.ts",
  "reading:put": "commands/ticket-mode/readings/put-cli.ts",
  "rescue:hunk": "commands/worktree/rescue-hunk-cli.ts",
  "row-claim": "row-claim.ts",
  "session:claim": "commands/claims/session-claim-cli.ts",
  "row-file": "commands/row-file-cli.ts",
  "ruling:record": "commands/decisions/ruling-record-cli.ts",
  "spawn:cycles": "commands/wake-cli.ts",
  "start": "install/service/service-cli.ts",
  "state:path": "commands/ticks/state-path-cli.ts",
  "status": "install/service/service-cli.ts",
  "stop": "install/service/service-cli.ts",
  "stash:whose": "commands/worktree/stash-whose-cli.ts",
  "survey": "readings/survey.ts",
  "ticket:capture": "commands/ticket-mode/capture-cli.ts",
  "ticket:card": "commands/ticket-mode/card-cli.ts",
  "ticket:checks": "commands/ticket-mode/checks-cli.ts",
  "ticket:hook": "commands/ticket-mode/hook-cli.ts",
  "ticket:page-reports": "commands/ticket-mode/page-reports-cli.ts",
  "ticket:pair": "commands/ticket-mode/pair-cli.ts",
  "ticket:paperwork": "ticket-mode/paperwork-command.ts",
  "ticket:plant-failure": "commands/ticket-mode/plant-failure-cli.ts",
  "ticket:pull-now": "commands/ticket-mode/pull-now-cli.ts",
  "ticket:queue-export": "commands/ticket-mode/queue-store/export-cli.ts",
  "ticket:remote-info": "commands/ticket-mode/remote-info-cli.ts",
  "ticket:review": "commands/ticket-mode/review-cli.ts",
  "ticket:review-local": "ticket-mode/local-review-command.ts",
  "ticket:serve": "commands/ticket-mode/server-cli.ts",
  "ticket:stack-live-check": pluginProgram("github", "stack-live-check-cli.ts"),
  "ticket:ui": "commands/ticket-mode/ui-server-cli.ts",
  "ticket:ui-served": "commands/ticket-mode/ui-served-cli.ts",
  "ticket:watchdog": "commands/ticket-mode/watchdog-cli.ts",
  "ticket:worktree": "commands/ticket-mode/worktree-cli.ts",
  "tool:check": "install/host-tool-cli.ts",
  "trace": "commands/trace/trace-cli.ts",
  "tracker:comment": "tracker-comment.ts",
  "update": "commands/install/update-cli.ts",
  "voice:enrol": pluginProgram("voice", "enrol-command.ts"),
  "wakes:per-row": "commands/readings/wakes-per-row-cli.ts",
  "work:gate": "work-gate.ts",
  "work:profile": "commands/worker-profile-cli.ts",
  "work:tick": "work-tick.ts",
  "work:wake": "commands/wake-cli.ts",
  "worker:state": "commands/agents/worker-state-cli.ts",
  "worker:stop-hook": "commands/agents/worker-stop-hook-cli.ts",
  "workflow:liveness": "commands/ci/workflow-run-liveness-cli.ts",
  "worktree:stamp": "worktree/worktree-owner.ts",
  "worktree:whose": "worktree/worktree-owner.ts",
  "worktrees:prune": "prune-worktrees.ts",
  "acceptance-commands": "commands/specs/acceptance-commands-cli.ts",
  "arm-pr": "pulls/arm-pr.ts",
  "auto-arm-sweep": "pulls/auto-arm-sweep.ts",
  "board-discussion": "commands/board/board-discussion-cli.ts",
  "board-snapshot": "commands/board/board-snapshot-cli.ts",
  "carry-branch": "commands/worktree/carry-branch-cli.ts",
  "changed-files": "commands/lib/changed-files-cli.ts",
  "close-rows-for-merged-pr": "commands/close-rows-for-merged-pr-cli.ts",
  "close-rows-sweep": "commands/close-rows-sweep-cli.ts",
  "closes-mismatch-check": "closes-mismatch-check.ts",
  "gate-snapshot-read": "ticks/gate-snapshot-read.ts",
  "hand-fix-ledger": "commands/failures/hand-fix-ledger-cli.ts",
  "merge-guard": "commands/pulls/merge-guard-cli.ts",
  "merge-queue": "commands/pulls/merge-queue-cli.ts",
  "org-retro": "commands/org-retro-cli.ts",
  "org-watch": "commands/org-watch-cli.ts",
  "outside-nightly": "commands/outside/outside-nightly-cli.ts",
  "outside-reports": "commands/outside/outside-reports-cli.ts",
  "outside-trunk": "commands/outside/outside-trunk-cli.ts",
  "owned-path-signoff": "commands/ownership/owned-path-signoff-cli.ts",
  "parent-recheck-summary": "commands/queue/parent-recheck-summary-cli.ts",
  "prune-compile-cache": "compile-cache/command.ts",
  "prune-tmp": "prune-tmp.ts",
  "queue-stalled": "queue/queue-stalled.ts",
  "reconstitution-drill": "commands/readings/reconstitution-drill-cli.ts",
  "row-reachability": "row-reachability.ts",
  "shadow-window": "shadow-window.ts",
  "token-audit": "commands/accounts/token-audit-cli.ts",
  "trunk-revert-guard": "commands/trunk/trunk-revert-guard-cli.ts",
  "trunk-sweep": "commands/trunk/trunk-sweep-cli.ts",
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
  "worktree/branch-inventory.ts": "the pure half of the branch inventory (classification); `branch-inventory-report.ts` runs it",
  "review/review-verdict.ts": "the one parser for a review verdict comment, imported by the programs that read verdicts",
  "holds/waiting-condition.ts": "the one reader of \"this row is waiting on something\", imported by the gate",
};
