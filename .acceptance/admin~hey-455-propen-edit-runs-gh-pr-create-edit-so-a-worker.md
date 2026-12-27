# `pr:open edit` edits a pull request (HEY-455)

The command table declares `edit` as a mode of `pr:open`: given first, it takes the place of the `create` the table otherwise supplies. Before, the script received both words and tried to create a pull request.

Acceptance:

```bash
node --import ./src/test-host/test-host-setup.ts --test src/packaging/started-programs/bin-commands.test.ts src/packaging/pr-open/pr-open-runs-every-ci-body-report.test.ts src/ticket-mode/pull-reading/opened-record.test.ts src/packaging/host-units/tool-form-hosts.test.ts
```
