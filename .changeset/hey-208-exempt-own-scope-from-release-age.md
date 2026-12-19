---
"agent-org": patch
---

Our own `@hey-proxie/*` scope is exempt from the release-age window, in pnpm (`minimumReleaseAgeExclude` in `pnpm-workspace.yaml`) and in CI's `release-age` hold and the clone-install sweep, which read the same list. Every third-party entry is still held.
