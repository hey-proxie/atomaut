The services guide (`docs/guide/services.md`) now says which scopes of a finished run the board ends, when, and what lives on after a pane closes (HEY-313).

Acceptance:

```bash
grep -F 'The scopes a finished run left are ended (HEY-244, HEY-292)' docs/guide/services.md
grep -F 'What lives on after a pane closes' docs/guide/services.md
node --import ./src/test-host-setup.ts --test src/install/services-guide.test.ts
node --import ./src/test-host-setup.ts --test src/ticket-mode/readme-pages.test.ts
node --import ./src/test-host-setup.ts --test src/ticket-mode/run-scope/end-left-scopes.test.ts
```
