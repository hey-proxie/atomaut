The root `.gitattributes` (A11-451) gave `src/ticket-mode/settings.test.ts` and `src/ticket-mode/config-schema.test.ts` git's `merge=union` driver. Two branches that each append a multi-line `test(...)` block at the end of `settings.test.ts` merged locally with no conflict and lost the first block's closing `});`. This change deletes `.gitattributes`, so both files merge with git's default driver and the same merge reports a conflict, as GitHub does. `.acceptance/admin-hey-199-merge-demo.sh` runs the demo in a scratch clone.

Acceptance:
```bash
git ls-files --error-unmatch .gitattributes; [ $? -ne 0 ]
git check-attr merge -- src/ticket-mode/settings.test.ts src/ticket-mode/config-schema.test.ts
bash .acceptance/admin-hey-199-merge-demo.sh HEAD conflict
bash .acceptance/admin-hey-199-merge-demo.sh 1cc1af43b clean
```
