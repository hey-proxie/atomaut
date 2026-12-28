A merged or closed pull request owes no paperwork: the Stop hook, a stored paperwork hold and `pr:open edit` all ask one function whether it is settled (HEY-543).

Acceptance:
```bash
node --import ./src/test-host/test-host-setup.ts --test src/pulls/settled-pull.test.ts src/pulls/pr-open-settled-edit.test.ts src/ticket-mode/paperwork/read.test.ts src/ticket-mode/paperwork/gate.test.ts src/ticket-mode/hook/merged-pull-stop.e2e.test.ts src/packaging/pr-open/pr-open-fresh-head.e2e.test.ts
```
