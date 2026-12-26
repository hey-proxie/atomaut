# HEY-432: the ui check does not wait for Ubuntu's package server

The `ui` job of `ci.yml` and the `repeat` job of `ui-publish-repeat.yml` install only the browser, with no `--with-deps`. Each download try has a limit of one minute, there is one retry, and when both fail an error line names the download server.

Acceptance:

```bash
node --import ./src/test-host/test-host-setup.ts --test src/packaging/workflow-runs/workflow-browser-download.test.ts src/packaging/ci-workflow/ci-ui-job.test.ts src/packaging/ci-workflow/ci-job-limits.test.ts src/packaging/ui-asset/ui-asset.test.ts
```
