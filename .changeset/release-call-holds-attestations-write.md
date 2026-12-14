---
"agent-org": patch
---

The release call holds `attestations: write`. The toolchain's release workflow, from c130b5f on, has an SBOM job that asks for it, and GitHub checks a called job's permissions against the caller's before anything runs. So without it every release ended in `startup_failure` (run 49159202768), even though `kind: tag` skips that job. `release-triggers-itself.test.ts` now requires the permission, on the call only and beside `kind: tag`, as it does for `id-token`.
