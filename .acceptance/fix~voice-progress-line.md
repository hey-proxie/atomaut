The liaison names what it is doing before longer work, even when the voice front has already acknowledged the message.

What happened (2026-12-17, the owner's MacBook, `ack: "front"`): after #2428 the spoken addendum said "Send no holding line: reply once, with the answer". On a Slack and Linear lookup that took 39 s, the owner heard the front's short acknowledgement and then nothing, and could not tell the liaison was working.

The acceptance criteria, and the test that proves each:

- The acknowledged addendum says not to acknowledge again, and to send a one-line reply naming the work first when the answer needs more than one quick lookup: `the acknowledged addendum still asks for a line naming the work before a longer piece of it ...` (`src/messaging/spoken-persona.test.ts`), reading the order `spokenProvenanceText` builds.
- A provider that does not acknowledge keeps the holding-line rule: the existing tests in the same file.

Consumer declaration: none.

Acceptance:
```bash
A11Y_PRIVATE_TMP_BASE=$PWD/.ptmp npx -y pnpm@10.34.5 -s exec rstest run --config scripts/rstest/rstest.config.ts src/messaging/spoken-persona.test.ts
```
