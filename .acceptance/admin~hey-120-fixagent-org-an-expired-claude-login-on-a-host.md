HEY-120: an expired Claude login on a host no longer makes every run idle at `/login` while the board restarts it. A pane at the login screen (`Please run /login`, `reached its time limit and cannot be renewed`, `OAuth token has expired`, `Invalid API key` with `/login`) is held as Waiting: Claude login and is never given a fresh agent. `fill()` reads `claude auth status --json` before it starts a run and a failed read holds every start but a talk session's. One `claude-login` needs-you item, and one banner on the Runs page, say ``the Claude login on <host> expired: run `claude auth login` on <host>``. The hold clears by itself when a read says the login works (a hold a pane raised needs one passing probe as well, at most every five minutes), and each held run is queued again as `login-restored` with its session and no fallback spent. `agent-org doctor` has a `claude login` row and a `claude token` row. The herdr and instance systemd units read an optional `EnvironmentFile=-%h/.config/agent-org/claude.env`, and `docs/guide/install.md` says how to use `claude setup-token` on an unattended host.

On the base, the pane, check-hold and resume cases of `pool-claude-login.test.ts` fail; the controls (a working worker, a pane that only quotes the text far up, a login that cannot be read) pass there too.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/claude-login.test.ts src/ticket-mode/pool-claude-login.test.ts src/install/doctor-claude-login.test.ts src/install/service-claude-environment.test.ts src/install/doctor.test.ts src/packaging/gh-call-ratchet.test.ts src/packaging/git-spawn-classification.test.ts
grep -c 'claude setup-token' docs/guide/install.md
grep -c 'CLAUDE_CODE_OAUTH_TOKEN' docs/guide/install.md
```

Mutation: remove the `watchLogin` call in `watchRunning` (`pool-watch.ts`) and the held-pane cases fail; make `loginHolds` return false in `startable` (`queue.ts`) and the check-hold case fails; drop `releaseRunOnLogin` from `clearHold` and the resume case fails.
