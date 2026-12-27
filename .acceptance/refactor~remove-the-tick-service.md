The tick's service and timer are not shipped, an update removes the copies an older release installed, and a reboot of an org-mode host asks systemd to stop nothing.

Acceptance:

```bash
set -euo pipefail
pnpm exec rstest run --config scripts/rstest/rstest.config.ts \
  src/host-units/unit-removal.test.ts src/host-units/units-run-installed-tool.test.ts \
  src/host-kernel/drained-reboot.test.ts src/host-kernel/deferral-streak.test.ts src/host-kernel/reboot-loop-and-read-back.test.ts \
  src/install/host-file/host-install-units.test.ts src/lib/versions/tool-version-agreement-installed.test.ts \
  src/packaging/host-install/host-tool-install.test.ts src/packaging/host-units/tool-form-hosts.test.ts src/packaging/host-project/host-project-paths.test.ts
```
