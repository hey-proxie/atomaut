A host file migration reads the version of a held run on a checkout from the checkout's `package.json`, so it no longer waits for a checkout at a release that reads the new form.

Acceptance:
```bash
node --import ./src/test-host/test-host-setup.ts --test src/install/migration/host-format.test.ts
```
