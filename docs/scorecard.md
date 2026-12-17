# OpenSSF Scorecard triage (HEY-62)

Every public repository runs `.github/workflows/scorecard.yml` weekly and publishes its score (`publish_results: true`, the chairman's decision of 2026-12-05, with the default workflow token and no admin PAT). This file is the org's record of the first scores: one row per failing check, classed **real** (the repository can change to pass it) or **by design** (passing needs something outside the org's control, or something a recorded decision rules out). A score of -1 means Scorecard found nothing to judge; it is not a failure. `Packaging` is -1 everywhere for that reason.

Read on 2026-12-17, from the scores published 2026-12-14. Scores move weekly: re-read before editing a row.

## Repositories covered

a11ign/a11ign, a11ign/toolchain, a11ign/control, a11ign/lab, a11ign/screenreader-worker, a11ign/screenreader-fleet, a11ign/documents, a11ign/announcement-emulator, a11ign/eslint-plugin-clean-code, a11ign/a11ign.github.io, a11ign/.github, hey-proxie/atomaut, hey-proxie/plugin (its workflow lands with the sibling pull request; it answers 404 until the first Monday run). The `zz-throwaway-*` repositories are scratch and carry no workflow.

```bash
curl -s https://api.securityscorecards.dev/projects/github.com/<owner>/<repo> | jq '.checks[] | select(.score >= 0 and .score < 10) | [.name, .score, .reason]'
```

## Follow-up requests

Filed through the board's New ticket route (`POST /api/writer`), one ticket per check, each `Refs HEY-62`:

- Request A, id `wmxrkcww2`: Token-Permissions, Pinned-Dependencies, Vulnerabilities, SAST, Security-Policy.
- Request B, id `wmxrkcwwz`: Code-Review, Signed-Releases, Binary-Artifacts, License.

## Failing checks

| Check | Where it fails (score) | Class | Reason given by Scorecard | Reason or follow-up |
| --- | --- | --- | --- | --- |
| Token-Permissions | a11ign/a11ign (0), a11ign.github.io (0), every other repository (9) | real | detected GitHub workflow tokens with excessive permissions | Request `wmxrkcww2`: `auto-arm.yml` grants job-level `actions: write`; narrow it or record why it is needed |
| Pinned-Dependencies | a11ign (2), atomaut (2), announcement-emulator (2), toolchain (4), lab (5), screenreader-fleet (5), control (6), documents (7), screenreader-worker (7), eslint-plugin-clean-code (7), a11ign.github.io (8) | real | dependency not pinned by hash detected | Request `wmxrkcww2`: GitHub-owned actions are pinned by tag, not SHA; pin every action by SHA |
| Vulnerabilities | atomaut (0), a11ign (0), eslint-plugin-clean-code (5), a11ign.github.io (7), toolchain (9), screenreader-worker (9), announcement-emulator (9) | real | N existing vulnerabilities detected | Request `wmxrkcww2`: clear or explicitly accept each OSV advisory |
| SAST | every repository (0) | real | SAST tool is not run on all commits | Request `wmxrkcww2`: run CodeQL, or another SAST tool, on pull requests |
| Security-Policy | every repository except a11ign/a11ign (0) | real | security policy file not detected | Request `wmxrkcww2`: a `SECURITY.md`; one in a11ign/.github covers a11ign, hey-proxie needs its own |
| Code-Review | a11ign/.github (0), screenreader-worker (0) | real | approved changesets 0 of N | Request `wmxrkcwwz`: require review in those repositories' rulesets |
| Signed-Releases | atomaut (0), screenreader-worker (0) | real | Project has not signed or included provenance with any releases | Request `wmxrkcwwz`: attach provenance to releases |
| Binary-Artifacts | control (8) | real | binaries present in source code | Request `wmxrkcwwz`: vendored `ansible/roles/worker/files/intel-e1d/e1d.sys` and `e1dmsg.dll`; fetch at deploy time with a pinned checksum |
| License | a11ign/.github (0), a11ign.github.io (0) | real | license file not detected | Request `wmxrkcwwz`: the ticket says a person chooses the license (a legal decision); this triage picks none |
| CI-Tests | a11ign/.github (5) | by design | 4 out of 8 merged PRs checked by a CI test | The four unchecked pull requests (#1 to #4, merged 2026-10-08 to 2026-10-13T12:21Z) predate the repository's first `gate.yml` commit (2026-10-13T12:37Z); #5 to #8 are checked. Nothing to change |
| Dependency-Update-Tool | a11ign/.github (0) | by design | no update tool detected | Renovate runs from `.github/workflows/renovate.yml` with the org preset `default.json` (both on `main`). Scorecard detects only a `renovate.json` or `dependabot.yml` by file name |
| Branch-Protection | every repository (5) | by design | branch protection is not maximal | The ticket's Decision of 2026-12-05: the default workflow token cannot read every rule, so the result is partial. No admin PAT |
| Maintained | every repository except a11ign/a11ign (0) | by design | project was created within the last 90 days | Clears itself 90 days after creation |
| CII-Best-Practices | every repository (0) | by design | no effort to earn an OpenSSF best practices badge detected | The badge needs enrolment on bestpractices.dev, which is outward-facing, and is a self-assessment, not a repository defect |
| Fuzzing | every repository (0) | by design | project is not fuzzed | TypeScript, Ansible and documentation repositories with no parser of untrusted binary input; Scorecard's fuzzers do not fit them |
| Contributors | every repository (3 or 6) | by design | project has N contributing companies or organizations | A small org. The score counts contributing companies, which the org cannot change |
