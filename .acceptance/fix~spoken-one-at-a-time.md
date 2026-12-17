The liaison speaks a list one item at a time, and loads its common tools when the seat starts rather than mid-conversation.

What happened (2026-12-17, the owner's work board, liaison transcript 09:52 to 10:00): asked about Anita's QA tickets, the liaison spoke a summary of all fifteen assigned to the owner, and the owner had to say "that's a lot of information, let's just focus on one at a time." Twice it loaded tools with ToolSearch in the middle of a request, about 5 to 9 s of silence each time.

The acceptance criteria, and the test that proves each:

- `SPOKEN_PERSONA` holds the one-at-a-time line: `the addendum asks for short answers, a list one item at a time, ...` (`src/messaging/spoken-persona.test.ts`).
- The liaison brief quotes the persona word for word, the new line included: `scenario 5: the brief quotes the spoken persona word for word ...` (`src/ticket-mode/liaison/seat.test.ts`), which failed until `brief.md` gained the line.
- `assistant.md` gains a "When the seat starts" section, read when `tickets.liaison.assistant` is on, that has the seat load its Linear, Slack and Claude in Chrome tools in one ToolSearch call before its first reply: `the assistant brief has the seat load its Linear, Slack and Chrome tools ...` (`src/ticket-mode/liaison/seat.test.ts`).

Mutation: removing the line from `SPOKEN_PERSONA` turns the persona test red. Removing it from `brief.md` turns scenario 5 red. Removing the "When the seat starts" section, or any of its three tool families, turns the assistant-brief test red.

Consumer declaration: none; the persona text grows by one line.

Acceptance:
```bash
npm run typecheck && npm run lint
npx rstest run --config scripts/rstest/rstest.config.ts src/messaging/ src/ticket-mode/liaison/
```
