HEY-243: `atomaut herdr:restart-check <dir>` asks the host's exposure (`ports()`) which serves to expect. A loopback-only host has no `tailscale` run and `serve-status.txt` and `summary.txt` say that no serve is expected; a serving host is reported on its exposure's ports; an exposure that cannot be read is reported with its reason. The resume result and the exit code do not depend on any of them.

The tests hand the command an exposure through its `exposure` seam, so the block reads no host file. On the base the seam does not exist and the loopback test fails because `tailscale` is run.

Acceptance:
```bash
npm run typecheck && npm run lint
node --import ./src/test-host-setup.ts --test src/install/herdr-restart-check.test.ts src/packaging/bin-commands.test.ts
```
