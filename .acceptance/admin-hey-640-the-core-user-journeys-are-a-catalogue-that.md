HEY-640 step 1 of 3: a catalogue of the user journeys, and one offline command that runs their tests and reports which are proven. A deliberately failed journey is visible, with the command that repeats it.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/journeys src/ticket-mode/fault-injection/scenarios.test.ts
node scripts/journeys/run.ts
bash -c 'node scripts/journeys/run.ts --only J-RECOVER-05 --fault J-RECOVER-05; test $? -eq 1'
node scripts/journeys/run.ts --only J-RECOVER-05
```
