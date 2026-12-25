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
  "agent-tool:update": "agents/agent-tool-update.ts",
  "board:document": "board/board-document.ts",
  "board:liveness": "board/board-schedule-liveness.ts",
  "board:record": "board/board-record.ts",
  "board:report": "board/board-report.ts",
  "board:settle": "settle-closed-rows.ts",
  "board:summary-check": "board/board-summary-check.ts",
  "branches:inventory": "worktree/branch-inventory-report.ts",
  "budget": "ticket-mode/jobserver/budget-command.ts",
  "branches:stranded": "worktree/stranded-branches.ts",
  "chairman:reply": "messaging/replies/reply-cli.ts",
  "command:check": "install/shell-command-cli.ts",
  "doctor": "install/doctor.ts",
  "dora": "readings/dora.ts",
  "errors": "mcp/errors-command.ts",
  "fleet:batch-now": "readings/fleet-gated-nightly.ts",
  "herdr-move:transcript": "install/herdr/herdr-move-transcript.ts",
  "herdr-upkeep:rows": "install/herdr-upkeep/herdr-upkeep-rows.ts",
  "herdr:restart-check": "install/herdr/herdr-restart-check.ts",
  "host:check": "host-units.ts",
  "host:install": "host-units.ts",
  "hygiene:report": "host/control-plane-hygiene.ts",
  "interrupt:session": "sessions/interrupt-session.ts",
  "machinery:flag": "flags/machinery-flag.ts",
  "mcp": "mcp/server.ts",
  "messaging:chats": "messaging/chats.ts",
  "messaging:check": "messaging/selftest/check.ts",
  "messaging:listen": "messaging/listen.ts",
  "messaging:pair": "messaging/providers/pair.ts",
  "messaging:selftest": "messaging/selftest/selftest.ts",
  "messaging:watch": "messaging/watch.ts",
  "onboard": "install/onboard.ts",
  "onboard:herdr-check": "install/herdr/herdr-scratch.ts",
  "onboard:transcript": "install/onboard/onboard-transcript.ts",
  "order:verify": "ownership/order-verify.ts",
  "plugin": "plugins/cli.ts",
  "pr:edit": "pulls/pr-open.ts",
  "pr:hold": "pulls/pr-hold.ts",
  "pr:open": "pulls/pr-open.ts",
  "pr:release": "pulls/pr-hold.ts",
  "primary:mark": "checkout/mark-primary-checkout.ts",
  "primary:update": "update-primary.ts",
  "process": "ticket-mode/ticket-process/command.ts",
  "prompt:session": "sessions/prompt-session.ts",
  "queue:table": "queue/queue-table.ts",
  "ready:audit": "queue/ready-label-audit.ts",
  "reading:put": "ticket-mode/readings/put-command.ts",
  "rescue:hunk": "worktree/rescue-hunk.ts",
  "row-claim": "row-claim.ts",
  "session:claim": "claims/session-claim.ts",
  "row-file": "row-file.ts",
  "ruling:record": "decisions/ruling-record.ts",
  "spawn:cycles": "wake.ts",
  "start": "install/service/service-cli.ts",
  "state:path": "ticks/state-path-command.ts",
  "status": "install/service/service-cli.ts",
  "stop": "install/service/service-cli.ts",
  "stash:whose": "worktree/stash-whose.ts",
  "survey": "readings/survey.ts",
  "ticket:capture": "ticket-mode/capture-command.ts",
  "ticket:card": "ticket-mode/card-command.ts",
  "ticket:checks": "ticket-mode/checks-command.ts",
  "ticket:hook": "ticket-mode/hook.ts",
  "ticket:page-reports": "ticket-mode/page-reports-command.ts",
  "ticket:pair": "ticket-mode/pair-command.ts",
  "ticket:paperwork": "ticket-mode/paperwork-command.ts",
  "ticket:plant-failure": "ticket-mode/plant-failure-command.ts",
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
  "tool:check": "install/host-tool-cli.ts",
  "trace": "trace/trace.ts",
  "tracker:comment": "tracker-comment.ts",
  "update": "install/update.ts",
  "voice:enrol": pluginProgram("voice", "enrol-command.ts"),
  "wakes:per-row": "readings/wakes-per-row.ts",
  "work:gate": "work-gate.ts",
  "work:profile": "worker-profile.ts",
  "work:tick": "work-tick.ts",
  "work:wake": "wake.ts",
  "worker:state": "agents/worker-state.ts",
  "worker:stop-hook": "agents/worker-stop-hook.ts",
  "workflow:liveness": "ci/workflow-run-liveness.ts",
  "worktree:stamp": "worktree/worktree-owner.ts",
  "worktree:whose": "worktree/worktree-owner.ts",
  "worktrees:prune": "prune-worktrees.ts",
  "acceptance-commands": "specs/acceptance-commands.ts",
  "arm-pr": "pulls/arm-pr.ts",
  "auto-arm-sweep": "pulls/auto-arm-sweep.ts",
  "board-discussion": "board/board-discussion.ts",
  "board-snapshot": "board/board-snapshot.ts",
  "carry-branch": "worktree/carry-branch.ts",
  "changed-files": "lib/changed-files.ts",
  "close-rows-for-merged-pr": "close-rows-for-merged-pr.ts",
  "close-rows-sweep": "close-rows-sweep.ts",
  "closes-mismatch-check": "closes-mismatch-check.ts",
  "gate-snapshot-read": "ticks/gate-snapshot-read.ts",
  "hand-fix-ledger": "failures/hand-fix-ledger.ts",
  "merge-guard": "pulls/merge-guard.ts",
  "merge-queue": "pulls/merge-queue.ts",
  "org-retro": "org-retro.ts",
  "org-watch": "org-watch.ts",
  "outside-nightly": "outside/outside-nightly.ts",
  "outside-reports": "outside/outside-reports.ts",
  "outside-trunk": "outside/outside-trunk.ts",
  "owned-path-signoff": "ownership/owned-path-signoff.ts",
  "parent-recheck-summary": "queue/parent-recheck-summary.ts",
  "prune-compile-cache": "compile-cache/command.ts",
  "prune-tmp": "prune-tmp.ts",
  "queue-stalled": "queue/queue-stalled.ts",
  "reconstitution-drill": "readings/reconstitution-drill.ts",
  "row-reachability": "row-reachability.ts",
  "shadow-window": "shadow-window.ts",
  "token-audit": "accounts/token-audit.ts",
  "trunk-revert-guard": "trunk/trunk-revert-guard.ts",
  "trunk-sweep": "trunk/trunk-sweep.ts",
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
