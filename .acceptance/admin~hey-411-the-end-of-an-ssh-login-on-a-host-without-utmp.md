The exact line `syslogin_perform_logout: logout() returned an error`, from a `session-<n>.scope` unit or `ssh.service`, is `info` in both rule sets (`rules.ts` and `vector.yaml.in`), unless it arrives at a priority of error. sshd writes it at the end of a login with a terminal on a host with no `/run/utmp`.

Acceptance:
```bash
node --import ./src/test-host/test-host-setup.ts --test src/monitoring/own-journal/own-journal.test.ts
```

Where Vector is installed (CI has none): `ATOMAUT_HOST_TESTS=1 ATOMAUT_VECTOR_BIN="$HOME/.local/share/atomaut-monitoring/vector" node --import ./src/test-host/test-host-setup.ts --test src/monitoring/vector.host.test.ts`

Mutation: remove the `loginUnit`/`noUtmpLogout` line from `knownLevel`, and the shared-cases test fails on the `session-851.scope` case.
