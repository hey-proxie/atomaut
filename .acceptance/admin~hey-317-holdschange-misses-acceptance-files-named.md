`holdsChange` now finds a ticket's change in an acceptance file named `<word>-<key>-…`, such as `admin-a11-481-…`, as well as `<key>-…` and `…~<key>-…`. Before this, such a ticket read as not installed, so its After-merge checks waited for a release for ever (HEY-317).

Acceptance:
```bash
node --import ./src/test-host-setup.ts --test src/ticket-mode/after-merge/installed.test.ts
node --input-type=module-typescript -e 'import { holdsChange } from "./src/ticket-mode/after-merge/installed.ts"; const missed = ["A11-473","A11-481","A11-506","A11-540","A11-549"].filter((key) => !holdsChange(".", key)); console.log("missed:", missed); process.exit(missed.length ? 1 : 0);'
```
