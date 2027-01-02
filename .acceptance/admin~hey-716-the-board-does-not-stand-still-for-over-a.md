# The file-hold answers are worked out once per queue (HEY-716)

Each answer of the overlap rule is kept with the entry or list it depends on, and the search walks the runs that hold files, not every entry. The answers are the ones from before.

Acceptance:
```bash
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/overlap-counts/answers.test.ts src/ticket-mode/overlap-counts/count.test.ts src/ticket-mode/idle-fill/detect.test.ts
```
