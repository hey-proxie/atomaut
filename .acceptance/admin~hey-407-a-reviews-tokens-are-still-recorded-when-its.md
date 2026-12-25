A review recorded after its reviewer was closed keeps its tokens: the board asks the reviewer plugin for the pull request's seat (reviewer contract 2.7). A review with no session to read is logged at level info, and one review is recorded once even when its head moves. (HEY-407)

Acceptance:

```bash
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/outcomes/review-end.test.ts plugins/atomic-reviewer/port/cloned-repository.test.ts plugins/atomic-reviewer/conformance.test.ts plugins/atomic-reviewer/index.test.ts src/plugins/fakes/reviewer.test.ts src/plugins/built-in.test.ts
```
