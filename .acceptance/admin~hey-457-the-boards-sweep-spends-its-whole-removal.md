The board's sweep gives `/tmp` a turn in every pass, even while old run directories hold more than a pass can remove (HEY-457). In a pool with a private base, `/tmp` is swept first with at most 100 of the pass's 500 removals and the run directories have what it does not use. A pass that uses all of its share on run directories is logged, at most once an hour, as info. A base that is `/tmp` itself, or a link into it, is still left to the run sweep, and a pass that runs out of removals leaves the `/tmp` cursor before the names it did not try.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/run-environment/run-isolation.test.ts src/ticket-mode/run-environment/legacy-temporary.test.ts
```
