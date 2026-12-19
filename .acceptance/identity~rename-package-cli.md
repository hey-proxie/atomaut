The package and the CLI take the name `atomaut` end to end, and every check is green on the branch (HEY-210). The rename applies to the tool's own identity (the package, the command, the launcher, the UI asset, the manifest marker, the MCP server name, and a sentence the tool says about itself). It leaves what the PR defers as it was: repository keys and slugs, fixture project names, tracker rows, the `AGENT_ORG_*` env, state directories, unit names and the `agentOrg` contract keys. The tests that the rename broke follow that rule; in the source, the `agentOrgCommand` doc comment keeps the `npx atomaut <command>` spelling the code recognises with its `remedies-say-pnpm` exemption count pinned to it, and the `primary:update` echo's allowlist entry covers the renamed command.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts \
  src/acceptance-file.test.ts \
  src/install/install-sh.test.ts \
  src/install/update.test.ts \
  src/packaging/host-install-agent-org-launcher.test.ts \
  src/packaging/host-project-paths.test.ts \
  src/packaging/host-tool-install.test.ts \
  src/packaging/installed-layout.test.ts \
  src/packaging/pr-open-region.test.ts \
  src/packaging/rows-unpark.test.ts \
  src/pr-open-other-repository-branch.test.ts \
  src/pr-open.test.ts \
  src/remedies-say-pnpm.test.ts \
  src/repeating-lines-primary-update-echo.test.ts \
  src/row-file-board.test.ts \
  src/row-tracker.test.ts \
  src/ticket-mode/board-filing/moved-repo.test.ts \
  src/ticket-mode/board-view.test.ts \
  src/ticket-mode/generated-files/declared.test.ts \
  src/ticket-mode/generated-files/overlap.test.ts \
  src/ticket-mode/hook-filings-route.test.ts \
  src/ticket-mode/hook-pane-route.test.ts \
  src/ticket-mode/hook-pull-routes.test.ts \
  src/ticket-mode/hook-settings-routes.test.ts \
  src/ticket-mode/hook-tracker-routes.test.ts \
  src/ticket-mode/hook.test.ts \
  src/ticket-mode/idle-fill/detect.test.ts \
  src/ticket-mode/idle-fill/sweep.test.ts \
  src/ticket-mode/overlap-hold.test.ts \
  src/ticket-mode/overlap-reserve.test.ts \
  src/ticket-mode/path-claims.test.ts \
  src/ticket-mode/planner-brief-claims.test.ts \
  src/ticket-mode/pool-checks.test.ts \
  src/ticket-mode/pr-open-ticket.test.ts \
  src/ticket-mode/providers.test.ts \
  src/ticket-mode/remote.test.ts \
  src/ticket-mode/repo-holds/move-route.test.ts \
  src/ticket-mode/repo-holds/moved-signals.test.ts \
  src/ticket-mode/retro/lessons.test.ts \
  src/ticket-mode/retro/retro.test.ts \
  src/ticket-mode/tracker-write-route.test.ts \
  src/ticket-mode/ui-served-command.test.ts \
  src/ticket-mode/workflow-startups/detect.test.ts \
  src/update-tool.test.ts \
  src/wake-start-fresh.test.ts \
  src/wake-teardown-keyed-rows.test.ts \
  src/work-gate-claim-stall-other-tracker.test.ts
pnpm ui:test
```

Mutation: remove `npx atomaut <command>` from the doc comment of `agentOrgCommand`, and `remedies-say-pnpm.test.ts` fails on its npm count (the exemption is pinned to 2 lines); remove the `atomaut primary:update` alternative from `src/repeating-lines.allowlist.json`, and `repeating-lines-primary-update-echo.test.ts` fails.

Consumer-declaration: none -- no host file key or contract changes.
