# HEY-255: the printed install command is one the CLI accepts

The Plugins page and the CLI's "is not installed" refusal now print `atomaut plugin install <name>` with `--replace` over another plugin and a quoted `--set` of each `atInstall` value.
The tests split each printed command with a real shell and pass the words to `runPlugin`. Slack is the one exception, since its `run` setting is the person's own instruction.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/plugins/cli.test.ts src/plugins/health.test.ts
pnpm --dir ui install --frozen-lockfile
pnpm ui:test src/plugins/plugins-secret.test.tsx
```
