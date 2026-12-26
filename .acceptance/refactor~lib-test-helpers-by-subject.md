The helpers of `src/lib` that stand in for programs in a test, that read source text, and that hold the guards' patterns are in folders of those names, each with its tests, and `level-line` is in `src/lib/text`. The test selection still sees a test that reads a module's source through the moved helper. The guard against a module that climbs out of the tool compares the climb with the depth of the file. Nothing a command does changes, and no test is gone: one title changed, because it names the path of `work-gate-source.ts`.

Acceptance:
```bash
set -euo pipefail
for f in stand-ins source-reading guards text; do [ "$(ls "src/lib/$f" | grep -vc '\.types\.ts$')" -le 20 ]; done
npx tsc --noEmit -p .
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/lib/source-reading/resolve-typescript.test.ts src/lib/source-reading/import-cycles.test.ts src/lib/source-reading/blank-comments-callers.test.ts src/lib/stand-ins/in-process-command.test.ts src/lib/stand-ins/stand-in-programs.test.ts src/lib/text/level-line.test.ts src/packaging/installed-layout/installed-layout.test.ts src/packaging/host-project/standalone-roots.test.ts src/packaging/check-changed/check-changed-declarations.test.ts src/packaging/work-gate-source/work-gate-source.test.ts src/ticket-mode/pr-state-machine/pr-state-machine.test.ts
```
