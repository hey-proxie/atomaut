Step 1 of HEY-289: an optional self-hosted stack (Vector, VictoriaLogs, VictoriaMetrics, Grafana) that reads both hosts' journals and shows failed units, repeated errors and load on one dashboard. `src/monitoring/install.ts` installs it; atomaut itself is unchanged.

The tests hold the ports to 127.0.0.1, the memory limits to 1 GB, retention to 30 days with a size cap, reporting to off and the images to their digests; they run the installer against a stand-in host. `vector.host.test.ts` runs Vector's own `vector test` and needs a Vector 0.64.0 binary (`ATOMAUT_HOST_TESTS=1 ATOMAUT_VECTOR_BIN=<path>`), so it is skipped here.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/monitoring/install.test.ts src/monitoring/scan.test.ts src/monitoring/load.test.ts
```

Mutation: publish a port of `host/monitoring/compose.yaml` without `127.0.0.1:` and `install.test.ts` fails; drop a pattern from `secret-patterns.json` and `scan.test.ts` fails.

Consumer-declaration: none -- no host file key or contract changes.
