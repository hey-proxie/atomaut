The store's monitoring tunnel finds the shipping host again by its pinned host key when its address changes, ends the old session that still holds the ports, and a host that sends no numbers for 10 minutes is a Grafana alert (HEY-295).

The host tests need `/usr/sbin/sshd` (about 5 minutes, loopback only) and, for the alert, Docker (about 1 minute, a throwaway project).

Acceptance:
```bash
node --import ./src/test-host-setup.ts --test src/monitoring/install.test.ts
ATOMAUT_HOST_TESTS=1 node --import ./src/test-host-setup.ts --test src/monitoring/tunnel.host.test.ts
ATOMAUT_HOST_TESTS=1 node --import ./src/test-host-setup.ts --test src/monitoring/silence-rule.test.ts
```
