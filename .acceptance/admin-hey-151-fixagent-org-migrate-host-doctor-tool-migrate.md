doctor, `doctor --fix`, the install move (`migrateInstall`) and onboard decide whether a host file is ticket-only with `hasTicketOnlyShape` (`tickets`, no `primary`, no projects), as `isTicketOnlyHost` does, and no longer by the absence of `primary` alone. A host with `tickets`, no `primary` and projects is therefore a project host to all of them: doctor asks the host place and the clone rows, `doctor --fix` refuses it with a named reason, the install move leaves the launcher and `tool` alone, and onboard writes no shim.

Acceptance:
```bash
node --import ./src/test-host-setup.ts --test src/install/ticket-only-shape-readers.test.ts
sh -c '! git grep -qE '"'"'hasOwn\([^)]*"primary"\)'"'"' HEAD -- src/install/migrate-host.ts src/install/doctor.ts src/install/tool-migrate.ts src/install/onboard.ts'
```

Mutation: put `!Object.hasOwn(parsed as object, "primary")` back in `acceptedHost` and the doctor test of `ticket-only-shape-readers.test.ts` fails.

Consumer-declaration: none -- no host file key or contract changes.
