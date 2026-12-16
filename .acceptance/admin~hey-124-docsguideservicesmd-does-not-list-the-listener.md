# The services guide lists the listener service (HEY-124)

`docs/guide/services.md` lists `listener` in the `start`, `stop` and `status` rows, says what it runs, where and who starts it, says `agent-org stop listener` keeps it stopped (the hard mute with the voice provider), and names it among the services `agent-org update` restarts. `src/install/services-guide.test.ts` holds the guide to `SERVICE_NAMES` and `TOOL_SERVICES`.

Acceptance:
```bash
node --import ./src/test-host-setup.ts --test src/install/services-guide.test.ts
node --import ./src/test-host-setup.ts --test src/ticket-mode/readme-pages.test.ts
node --import ./src/test-host-setup.ts --test src/install/listener-service.test.ts
```
