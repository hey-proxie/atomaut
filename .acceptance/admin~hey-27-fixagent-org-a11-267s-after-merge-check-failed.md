The dependency sweep removes a `failed` entry of `dependency-tickets.json` whose pull request is no longer open, for a repository whose pull requests it could list, and asks once more for a request whose runs are used up as soon as the board runs a release other than the one that recorded the failure. `filed` and `requested` entries are kept.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/dependency-updates/sweep.test.ts
```

Mutation: drop the `forgetGoneFailures` call in `sweep.ts` and "a failed major whose pull request merged is dropped" fails; drop the release clause of `due` in `context.ts` and "an exhausted failure on an open pull request is asked once more in a newer release" fails; record no `release` in `settle.ts`'s `failedEntry` and "that extra run is the only one for the release" fails.
