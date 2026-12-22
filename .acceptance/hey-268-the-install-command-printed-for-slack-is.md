The install command printed for `slack` (Plugins page, and the CLI's `slack is not installed: run ...`) is now `atomaut plugin install slack --set 'run=<your instruction, naming {prs} and {dir}>' --confirm`. The CLI accepts it once the angle-bracket text is replaced, and refuses it unedited with nothing written.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/plugins/cli.test.ts src/plugins/health.test.ts src/plugins/registry.test.ts
```

Mutation: in `src/plugins/manage.ts`, remove the call to `refuseUneditedPlaceholders`, and "HEY-268: slack's printed command pasted unedited is refused, naming the placeholder, and nothing is written" fails.
