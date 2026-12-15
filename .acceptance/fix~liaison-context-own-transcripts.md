On a ticket host, `messaging/converse.ts` delivers to the liaison with `contextRoot` set to the Claude Code project folder of the liaison's own folder (`liaisonTranscripts` in `seat-session.ts`), so the compact check before an order reads only the liaison's transcripts; a host with a project keeps the machine-wide search.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/seat-session.test.ts src/messaging/converse.test.ts src/prompt-session.test.ts
```

Mutation: make `liaisonTranscripts` return undefined and its ticket-host test fails; drop the `contextRoot` in `inHostSession` (which `realQueue` delivers through) and "an order to the liaison is checked against its own transcripts" fails.

Consumer-declaration: none -- no setting or host file key changes.
