A lease whose caller named no `--jobs` gives cores back, down to a fair share, to an ask that has waited 60 seconds, and an ask that has waited 10 minutes for cores is told which lease holds the most (HEY-655).

Acceptance:
```bash
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/jobserver/desk-fair-share.test.ts src/ticket-mode/jobserver/desk/waiting-list.test.ts src/ticket-mode/budget-waits/card.test.ts src/ticket-mode/jobserver/budget-command/show.test.ts src/ticket-mode/jobserver/desk-kept-cores.test.ts src/break-check/host-share/kept-cores.test.ts src/ticket-mode/jobserver/budget-command/share-words.test.ts src/ticket-mode/jobserver/budget-command-kept-cores.test.ts
```
