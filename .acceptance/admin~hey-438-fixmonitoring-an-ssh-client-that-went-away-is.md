# HEY-438: an ssh client that went away is not an error of the host

sshd's `Read error from remote host <address> port <n>: No route to host`, and the same ending `Connection timed out`, from a `session-<n>.scope` or `ssh.service`, are `info`. The same line ending `Connection reset by peer`, and the same text from another unit, stay errors.

The proof runs the board's rules over the shared cases and compares every expression of `vector.yaml.in`'s `shape` transform with them. The same cases run through Vector itself in `src/monitoring/vector.host.test.ts`, which CI skips for want of Vector; the pull request body quotes its run on the host.

Acceptance:

```bash
node --import ./src/test-host/test-host-setup.ts --test src/monitoring/own-journal/own-journal.test.ts
```
