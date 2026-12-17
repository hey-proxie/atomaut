`agent-org voice:enrol` works again, and works through the voice helper.

What happened (2026-12-17, the owner's MacBook): `voice:enrol --helper` recorded for 75 seconds and then failed with "Cannot access 'RECORDERS' before initialization", because the command ran from the top of its module before the recorders below it were set. With that fixed, the next run heard only 3 of the 5 sentences it needs: through the helper's voice processing, some lines measured under the 1.5 s minimum. A third run with a 1 s minimum kept a voiceprint from 5 of 5 sentences, every utterance scoring 0.52 to 0.91 against it.

The acceptance criteria, and the test that proves each:

- The command, run as a program, gets past its constants to the model fetch: `the voice:enrol command, run as a program, gets as far as fetching the model ...` (`plugins/voice/enrol.test.ts`). It runs `enrol-command.ts` in a child process with fetch stubbed offline, and fails with the entry point back above `RECORDERS` (checked: 1 of 6 failed).
- The recorders are passed to `enrol` at call time, not read from the module.
- Sentences count from 1 s: `a line of one second counts as a sentence ...` enrols five 1 s lines (the VAD hears 1.02 s each). With the minimum back at 1.5 s it fails, as does the next test (checked: 2 of 8 failed).
- A failed enrolment lists the voiced seconds of each thing heard: `a refused enrolment says how long each thing it heard was voiced ...` reads four 1 s lines and one of 0.9 s (heard as 0.90 s, under the minimum), and matches `heard 4 sentences ... (voiced seconds of each thing heard: 1.0 1.0 1.0 1.0 0.9)`. Without the detail it fails (checked: 1 of 8 failed).
- The recorders reach `enrol` at call time: the child-process test above fails while they are read from the module before it is initialised.

Consumer declaration: none; the command's flags and the voiceprint file are unchanged.

Acceptance:
```bash
A11Y_PRIVATE_TMP_BASE=$PWD/.ptmp npx -y pnpm@10.34.5 -s exec rstest run --config scripts/rstest/rstest.config.ts plugins/voice/enrol.test.ts plugins/voice/voiceprint.test.ts
```
