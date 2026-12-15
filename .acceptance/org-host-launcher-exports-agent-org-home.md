An org host's `agent-org` launcher (`host/agent-org`, rendered by `host:install`) sets `AGENT_ORG_HOME` to the agent-org home its `@@tool@@` was resolved from, and `AGENT_ORG_HOST` to `<home>/host.json` when that file is there, as the shim of `install.sh` does (A11-586). A value the shell already sets is kept, and its code lines are equal to `launcherText`'s.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/host-units/launcher-render.test.ts
```

Mutation: render `@@agentOrgHome@@` as an empty string in `withTool`, and the custom-home test fails; revert the template to the single `exec` line and four of the launcher-render tests fail.

Consumer-declaration: none -- no host file key or contract changes. A new placeholder, `@@agentOrgHome@@`, is rendered for the one shipped script that takes it.
