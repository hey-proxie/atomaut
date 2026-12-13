HEY-8, step 1 of 3: the a11ign tickets and repositories the tool had built in become settings. `tickets.dependencyEpic` replaces `A11-251`, `tickets.toolRepository` replaces the watchdog's and the unrouted wait's `a11ign/agent-org`, and the row path reads the tool's repository from the project declaration's `agent-org` entries. `trace` also stops asking other projects for a11ign's two package-move rows. An unset setting, or an undeclared entry, turns that part off; nothing of a11ign's stands in for it.

The block runs typecheck and lint, then the tests this change adds or edits. `src/ticket-mode/no-a11ign-defaults.test.ts` is the proof:

- with both settings unset, the board's sweeps read no ticket and ask the ticket writer for nothing
- with both set to another project's, the three kinds of request it makes name no a11ign ticket or repository, and the only ticket read for their team is that project's epic
- a process serving a project that declares no `agent-org` entry gets no tool repository anywhere in the row path, and one that declares its own gets its own

`src/row-tracker.test.ts` shows the row path follows the declaration an operation is given, not the home project's: two declarations in one process give two different tool repositories.

`src/ticket-mode/unrouted-waits/sweep.test.ts` also shows that a wait recurring while `tickets.toolRepository` is unset is not filed later for a case the closed ticket already named.

`src/trace/aggregate.test.ts` holds the `trace` case: a project that does not declare both moved packages, as only a11ign does, is asked for no move row.

Acceptance:
```bash
npm run typecheck && npm run lint
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/no-a11ign-defaults.test.ts src/ticket-mode/dependency-updates/sweep.test.ts src/ticket-mode/dependency-updates/ticket-request.test.ts src/ticket-mode/watchdog-defect.test.ts src/ticket-mode/unrouted-waits/sweep.test.ts src/ticket-mode/main-red/sweep.test.ts src/ticket-mode/main-red/held-checks.test.ts src/ticket-mode/settings.test.ts src/ticket-mode/config-schema.test.ts src/ticket-mode/readme-keys.test.ts src/row-tracker.test.ts src/decision-run/classes/row-call-count-signal.test.ts src/trace/aggregate.test.ts
```

`src/ticket-mode/server.test.ts`, whose one edited case names the epic in the board's settings, is left to CI's suite, which runs it.

Mutation: none -- no mutant run; `src/ticket-mode/no-a11ign-defaults.test.ts` was run against main's code and fails there, which is the red this change owes
