The receiving collector no longer takes a whole burst in one post (a sender posts at most 1,000 lines, and the receiver passes them on at 1,000 or after 1 s), its unit has 256M where a shipper's keeps 128M, and `atomaut update` delivers the unit and removes a limit set by hand on it. `refresh.test.ts` and `install.test.ts` hold the unit, the override and the batch settings. `collector-restart.host.test.ts` (run by CI's host-tests group `shipping`, or by hand with `ATOMAUT_HOST_TESTS=1` and `ATOMAUT_VECTOR_BIN`) holds that no line is lost over a kill and a stop.

Acceptance:
```bash
node --import ./src/test-host/test-host-setup.ts --test src/monitoring/refresh.test.ts src/monitoring/install.test.ts src/host-units/unit-node.test.ts
```

Consumer-declaration: none -- the monitoring stack is the tool's own; no consumer imports what changed.
