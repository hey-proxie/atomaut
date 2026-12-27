# The memory host tests start on a disk that is a little busy (HEY-502)

The wait before `host-tests (memory)` passes a look under half of the figures at which the memory tests refuse a host, imported from the files `state.ts` judges by, instead of a fixed `full avg10` under 1. A steady 2% passes; a disk at a refusal figure does not.

Acceptance:

```bash
node --import ./src/test-host/test-host-setup.ts --test src/packaging/host-tests/wait-for-quiet.e2e.test.ts
```
