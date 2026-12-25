The monitoring rules give the kernel's line about a `bwrap` refused a capability under the profile `unpriv_bwrap` the level info. Another program refused under that profile is still an error.

Acceptance:

```bash
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/monitoring
```
