# The last false errors: a stated level wins, quoted text is not a failure, and an update delivers the rules

The store's rules (`vector.yaml.in`, mirrored in `rules.ts`) gain a `warn` level, read a stated level before a line's words, treat quoted text as info, and `atomaut update` brings the installed collector rules up to date.

Acceptance:

```bash
node --import ./src/test-host/test-host-setup.ts --test src/monitoring/own-journal/own-journal.test.ts src/monitoring/refresh.test.ts src/packaging/reviewer-door-install.test.ts
```
