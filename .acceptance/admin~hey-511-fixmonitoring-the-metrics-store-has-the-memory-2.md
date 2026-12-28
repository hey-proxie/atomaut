A container of the monitoring store that restarted since the board's last look, or was killed for memory, is listed in the Health lane of `needs_attention` and said by `check_in`, with its name, how often and the reason; a kill inside a test's own limit is not (HEY-511, step 2 of 2).

Acceptance:
```bash
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/store-restarts/store-restarts.test.ts src/mcp/check-in/check-in-tool.test.ts src/mcp/attention/lanes.test.ts
```

Mutation: make `syncStoreRestarts` return at once and `store-restarts.test.ts` fails; drop the `task_memcg` test in `look.ts` and "a test's own kill gives none" fails; take `"store-restarted"` out of `HEALTH` in `lanes.ts` and `lanes.test.ts` and the `health: 1` case of `check-in-tool.test.ts` fail.

Consumer-declaration: none -- no host file key or contract changes.
