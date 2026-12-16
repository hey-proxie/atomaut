The idle watch, and the instance-only restart pass, read an idle run's background work from its transcript first and its pane second, as the stall watch does (HEY-94). A run that wrote `working` and waits only on a background agent is no longer sent the resume prompt, given a fresh agent or started again for a lost environment. A restart's resume prompt that herdr refused is still tried again on the pane's word alone, since the restart may have killed work the transcript goes on showing. A transcript's `live` work counts only until the run's wait deadline: the `until` of its `working` note, else three hours after the note, else three hours after its idle clock started. Past that the pane decides.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pool-idle-transcript.test.ts src/ticket-mode/pool-resume.test.ts
```

Mutation: read only the pane in `hasBackgroundWork` (`pool-resume.ts`) and "a run waiting on a lone background agent is not idle" fails; return `Number.POSITIVE_INFINITY` from `transcriptLiveUntil` and "a run with no outcome file holds on a live transcript for BACKGROUND_WAIT_MS" and "past its note's `until` a run lacking its environment is started again" fail; drop the `over` return and "a transcript that shows every start ended outranks a pane that counts a shell" fails.
