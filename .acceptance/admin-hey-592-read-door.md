The monitoring store gets a read door (HEY-592, step 1 of 3): a program at the end of the tunnel's metrics forward, on a Unix socket, that passes the shipper's figures on to Vector and answers three limited, secret-checked reads. `atomaut update` installs it on a store with a tunnel.

Acceptance:
```bash
node --import ./src/test-host/test-host-setup.ts --test src/monitoring/read-door/door.test.ts src/monitoring/read-door/serve.test.ts src/monitoring/read-door/install-door.test.ts src/monitoring/read-door/installer.test.ts src/monitoring/read-door/bounds.test.ts src/monitoring/install.test.ts
```
