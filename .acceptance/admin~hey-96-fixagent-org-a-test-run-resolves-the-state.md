HEY-96: the host the test runner lays now declares a `stateDir` inside the run's scratch directory, so a test that uses a default state path reads and writes there and not the machine's `~/.cache/a11ign`. A host that a test writes itself declares none, so in a test run `stateEntryPath` answers the same directory for it on the machine's `HOME`; a `HOME` a test made up is left as it is. A test that gives a child its own `HOME` to hold state now also gives it a host with no `stateDir` (`hostFileWithoutStateDir`), and `copyToolAndProject` does the same for a copy of the tool.

The block runs typecheck and lint, the ticket's reproduction command (it must print a path under the temporary directory that ends in `/state`), and the runner's and the copy's own cases. The other tests this change touches reach the tool's `gh` readers, so CI's test job runs them with the whole suite.

On the base, the reproduction command prints `~/.cache/a11ign` and exits 1, and the new cases fail.

Acceptance:
```bash
npm run typecheck && npm run lint
node --import ./src/test-host-setup.ts -e 'import("./src/work-gate/vocabulary.ts").then(({ REVIEWER_STATE_DIR: dir }) => { console.log(dir); if (!dir.startsWith(require("node:os").tmpdir() + "/") || !dir.endsWith("/state")) process.exit(1); })'
node --import ./src/test-host-setup.ts --test src/test-host.test.ts src/packaging/copied-tool-fixture.test.ts
```
