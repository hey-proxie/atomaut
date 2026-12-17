The liaison speaks a list one item at a time, and an assistant seat is started told to load its common tools before its first reply, rather than mid-conversation.

What happened (2026-12-17, the owner's work board, liaison transcript 09:52 to 10:00): asked about Anita's QA tickets, the liaison spoke a summary of all fifteen assigned to the owner, and the owner had to say "that's a lot of information, let's just focus on one at a time." Twice it loaded tools with ToolSearch in the middle of a request, about 5 to 9 s of silence each time.

The acceptance criteria, and the test that proves each:

- `SPOKEN_PERSONA` holds the one-at-a-time line: `the addendum asks for short answers, a list one item at a time, ...` (`src/messaging/spoken-persona.test.ts`).
- The liaison brief quotes the persona word for word, the new line included: `scenario 5: the brief quotes the spoken persona word for word ...` (`src/ticket-mode/liaison/seat.test.ts`), which failed until `brief.md` gained the line.
- An assistant seat is started with a prompt that ends with `ASSISTANT_TOOLS_FIRST`: load the Linear, Slack and Claude in Chrome tools in one ToolSearch call before the first reply. A board-only seat is not told it: `tickets.liaison.assistant starts the seat with --chrome ... and load its common tools before its first reply` and `without tickets.liaison.assistant ...` (`src/ticket-mode/liaison/seat.test.ts`), which read the start command the board runs.

Mutation: removing the line from `SPOKEN_PERSONA` turns the persona test red. Removing it from `brief.md` turns scenario 5 red. Dropping `ASSISTANT_TOOLS_FIRST` from the start prompt turns the assistant-seat test red. Adding it for every seat turns the board-only test red.

Consumer declaration: none; the persona text grows by one line.

Acceptance:
```bash
npm run typecheck && npm run lint
npx rstest run --config scripts/rstest/rstest.config.ts src/messaging/ src/ticket-mode/liaison/
```
