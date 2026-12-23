Step 2 of 2 of HEY-320: an hourly unit pair runs `atomaut prune-compile-cache --timer`, `GET /api/host` and `board_status` serve its figures, and the "Hosts and failures" dashboard shows each host's entries left. The kernel reboot's drain does not wait for the unit.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/compile-cache/compile-cache.test.ts src/compile-cache/shipped.test.ts src/ticket-mode/host-route.test.ts src/mcp/host-lines.test.ts src/host-kernel.test.ts src/no-loader.test.ts src/host-units/units-run-installed-tool.test.ts src/host-units/unit-removal.test.ts src/packaging/host-project-paths.test.ts
npm run typecheck
npm run lint
```

Mutation: drop the `INTERRUPTIBLE_SERVICE` clause in `whatHolds` and the HEY-320 case of `host-kernel.test.ts` fails; drop the `ATOMAUT_HOME` line of the tool form and `shipped.test.ts` fails; drop `complete=true` from the panel's query and `shipped.test.ts` fails.

`src/packaging/host-units.test.ts` (the timer partition) and `src/compile-cache/shipped-gh.test.ts` (the unit reaches no `gh`) are left out of the block because they need git history; CI runs them.

Consumer-declaration: none -- `GET /api/host` gains an optional `compileCache`; no host file key changes.
