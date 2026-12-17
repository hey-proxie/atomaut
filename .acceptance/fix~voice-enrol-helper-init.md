`agent-org voice:enrol` works again, and works through the voice helper.

What happened (2026-12-17, the owner's MacBook): `voice:enrol --helper` recorded for 75 seconds and then failed with "Cannot access 'RECORDERS' before initialization", because the command ran from the top of its module before the recorders below it were set. With that fixed, the next run heard only 3 of the 5 sentences it needs: through the helper's voice processing, some lines measured under the 1.5 s minimum. A third run with a 1 s minimum kept a voiceprint from 5 of 5 sentences, every utterance scoring 0.52 to 0.91 against it.

The acceptance criteria, and the test that proves each:

- The command, run as a program, gets past its constants to the model fetch: `the voice:enrol command, run as a program, gets as far as fetching the model ...` (`plugins/voice/enrol.test.ts`). It runs `enrol-command.ts` in a child process with fetch stubbed offline, and fails with the entry point back above `RECORDERS` (checked: 1 of 6 failed).
- The recorders are passed to `enrol` at call time, not read from the module.
- Sentences count from 1 s, and a failed enrolment lists the voiced seconds of each thing heard: the existing `heard 2 sentences .* needs 5` test still passes.

Consumer declaration: none; the command's flags and the voiceprint file are unchanged.

Acceptance:
```bash
A11Y_PRIVATE_TMP_BASE=$PWD/.ptmp npx -y pnpm@10.34.5 -s exec rstest run --config scripts/rstest/rstest.config.ts plugins/voice/enrol.test.ts plugins/voice/voiceprint.test.ts
```
