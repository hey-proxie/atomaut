Vector's `Invalid record from journald, discarding` for a text that begins `-- cursor: ` is `info` in both rule sets (`rules.ts` and `vector.yaml.in`), unless it arrives at a priority of error. The same message for any other text stays an error, and so does the same line from another unit.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/monitoring/own-journal/own-journal.test.ts
```

Where Vector is installed (CI has none): `ATOMAUT_HOST_TESTS=1 ATOMAUT_VECTOR_BIN="$HOME/.local/share/atomaut-monitoring/vector" node --import ./src/test-host/test-host-setup.ts --test src/monitoring/vector.host.test.ts`

Mutation: make `levelOfVector` skip `vectorLastCursor`, and the shared-cases test fails.
