Every After-merge check names who runs it, and the oldest one waiting gets the next free check run. A line that begins "On <machine> after …" reads the machine as its owner. A line that names no one shows "run by the board", "run by an agent" or "run by the person" where it said "owner not named", on the person's list and in the ticket comment. A free check run goes to the check listed longest ago, a verifier run or a migration pass. An agent check with no run says why on its ticket's Run detail. A later run's line gets its own check while an earlier run's check of another line is still open.

The tests run against a copy of the fixture project, as CI's `suite` job does, so the caller's `AGENT_ORG_HOST` does not matter.

Acceptance:
```bash
bash -c 'p="$(mktemp -d)" && trap "rm -rf \"\${p:?}\"" EXIT && cp -r src/packaging/fixtures/project-tree/. "$p" && sed -i "s|@@PROJECT@@|$p|" "$p/.agent-org/host.json" && git -C "$p" init -q && git -C "$p" add -A && git -C "$p" -c user.name=fixture -c user.email=fixture@example.invalid commit -q -m fixture && AGENT_ORG_HOST="$p/.agent-org/host.json" pnpm exec rstest run -c scripts/rstest/rstest.config.ts "$@"' fixture src/ticket-mode/done-when.test.ts src/ticket-mode/ticket-comments.test.ts src/ticket-mode/board-view.test.ts src/ticket-mode/pool-check-runs.test.ts src/ticket-mode/pool.test.ts src/ticket-mode/after-merge/checks.test.ts src/ticket-mode/after-merge/sweep.test.ts
pnpm --dir ui install --frozen-lockfile && pnpm ui:build && pnpm ui:test
```

Consumer-declaration: none -- the change is in what the ticket board records and draws. No project's declaration names it.
