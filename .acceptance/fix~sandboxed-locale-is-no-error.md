The kernel's refusal of a socket to `locale`, where the socket is a `bwrap` sandbox's, is `info` in both rule sets (`rules.ts` and `vector.yaml.in`). Any other refusal to `locale`, a socket of anything but a sandbox, and the same refusal to another program stay errors.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/monitoring/own-journal/own-journal.test.ts
```

Where Vector is installed (CI has none): `ATOMAUT_HOST_TESTS=1 ATOMAUT_VECTOR_BIN="$HOME/.local/share/atomaut-monitoring/vector" node --import ./src/test-host/test-host-setup.ts --test src/monitoring/vector.host.test.ts`

Mutation: take the `locale` part out of `innerSandbox`, and the shared-cases test fails.
