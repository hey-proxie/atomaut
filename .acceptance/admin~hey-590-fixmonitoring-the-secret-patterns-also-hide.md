The secret patterns (HEY-590) hide password, token and key variables, a key after a space and PGP key blocks, and `src/` reads one list (`host/monitoring/vector/secret-patterns.json`) through `src/monitoring/secret-text.ts`.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/monitoring/secret-text.test.ts src/monitoring/scan.test.ts src/packaging/source-guards/one-secret-list.test.ts src/messaging/core-ledger.test.ts
```

Mutation: in `host/monitoring/vector/secret-patterns.json` drop the `named-setting` entry, and "every line of the table that names a secret is one" fails.
