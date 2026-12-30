The case "what the holder starts while it waits has no hold of the lock" lists the files of a `sleep` that has just started, and reads each one. A starting program opens and closes its libraries, so a listed file can be gone when it is read, and the case failed with ENOENT. The list is now read again. A process that has ended still makes it throw, so no case passes on an empty list. The file needs `/proc`: on a Mac each of its cases is skipped.

Acceptance:

```bash
set -euo pipefail
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/packaging/suite-slots/suite-slot-hold.e2e.test.ts
```
