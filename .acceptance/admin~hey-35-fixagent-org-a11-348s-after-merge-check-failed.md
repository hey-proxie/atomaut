HEY-35: the `/tmp` janitor, and every other shipped unit, starts on a host whose `node` is not at `~/.local/bin/node`. The host install (a person's and an update's) links the node it runs under there, `host:check` reports `NODE MISSING` and `UNIT FAILED`, and the board's `/tmp` note names the janitor under the project's own unit prefix.

The first command runs what proves it: both installs leave a node that runs where the janitor's `ExecStart` looks, one that is there is left alone, `host:check` names a unit whose node is gone, and the note names the host's own timer. The base fails it: it links no node, has no `NODE MISSING` finding, and names `a11ign-tmp-prune.timer` on every host.

Acceptance:
```bash
npm run typecheck && npm run lint
npx rstest run --config scripts/rstest/rstest.config.ts src/host-units/unit-node.test.ts src/ticket-mode/host-alerts.test.ts src/host-units/host-install-unattended.test.ts src/host-check-home-specifier.test.ts src/packaging/git-spawn-classification.test.ts src/work-gate-host-drift-manual-fix.test.ts
grep -n "units start" docs/installing-and-updating.md
```

History: full

Mutation: with `unitNodeStep` taken out of `upkeepSteps` and `hostUnitsInstallWithNode`, the two install cases of `src/host-units/unit-node.test.ts` fail.
