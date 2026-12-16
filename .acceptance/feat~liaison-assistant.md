With `tickets.liaison.assistant: true`, a ticket host's liaison starts with `--chrome` and is told to read `assistant.md`, which widens it into the person's assistant on the machine, with three limits kept. Off by default.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/liaison/seat.test.ts
```

Mutation: make `isLiaisonAssistant` answer true for any value and "without tickets.liaison.assistant, or with it anything but true…" fails; drop `liaisonAssistantFlags` from the start line, or put it after the seat's flags, and "tickets.liaison.assistant starts the seat with --chrome before its own flags…" fails; drop the assistant sentence from `liaisonFirstPrompt` and the same test fails; delete `assistant.md` and it fails too.

Consumer-declaration: a new host-file key `tickets.liaison.assistant` (boolean, read in `src/ticket-mode/liaison/seat.ts`, documented in `docs/guide/voice-cut-over.md`), and a new shipped file `src/ticket-mode/liaison/assistant.md`. No host changes unless it sets the key.
