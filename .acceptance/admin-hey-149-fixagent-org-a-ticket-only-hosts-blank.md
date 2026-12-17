On a ticket-only host (a host file with a `tickets` block, no `primary` and no projects) the project root resolves to `""`. A reader that joined a path onto it read the working directory's `.agent-org/` as the project's, `git` ran with `cwd: ""`, and `gh --repo ""` read the working directory's repository (HEY-149). Each reader that turns a root into a path or a process now refuses with `TicketOnlyHostRefusal`, whose message names the host file, says `ticket-only host` and says the host file names no `primary`. A `gh` call aimed at a blank repository, or at none while the project declares none, is refused before `gh` starts. `primary:update --drift` still says it asked nothing.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/install/ticket-only-host-readers.test.ts src/install/ticket-only-host-commands.test.ts src/ticket-mode/reviewer-gate/gate-declarations.test.ts
```

Mutation: make `projectRootOrRefuse` return its argument and the program tests (`outside-trunk`, `primary:update`, the role-brief reader) fail; drop the `refuseBlankRepository` call from `realExec` and its test fails; drop `projectRepositoryOrRefuse` from `ghWithin` and the `work:gate` test sees a `gh` start.

Consumer-declaration: none -- no host file key or contract changes.
