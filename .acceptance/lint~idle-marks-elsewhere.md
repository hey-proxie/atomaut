534 non-null marks (`!`) outside `src/ticket-mode/`, each on a value TypeScript already takes as present, are gone. The JavaScript the files compile to is the same.

Acceptance:

```bash
set -euo pipefail
node scripts/lint.ts
node_modules/.bin/tsc --noEmit -p tsconfig.json
```
