HEY-640 step 2 of 3: recovery scenarios for a worker crash, a provider outage and a merge conflict, four checks after every scenario, and a fix for a defect they found: a provider outage handed every run to a person.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/journeys src/ticket-mode/fault-injection src/ticket-mode/claude-account/provider-wait.test.ts src/accounts/account-limit-message.test.ts
node scripts/trials/fault-injection.ts
node scripts/journeys/run.ts
bash -c 'node scripts/journeys/run.ts --only J-RECOVER-03 --fault J-RECOVER-03; test $? -eq 1'
node scripts/journeys/run.ts --only J-RECOVER-03
```
