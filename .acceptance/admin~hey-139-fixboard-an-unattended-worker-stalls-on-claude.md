A run stopped on Claude Code 2.1.348's dangerous-`rm` prompt, the main agent's or a background subagent's, is answered Esc and told to rewrite the command with `${VAR:?}`, and no card is raised until the board's three declines are used up.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/safety-prompt-2-1-348.test.ts src/ticket-mode/pool-decline-2-1-348.test.ts
```

Mutation: take the key hint out of `TOOL_HEADING` and the subagent's cases fail; drop `promptByText` and the unparsed and scrolled-off cases fail; drop `isMenuAtFoot` and the question-menu and quoted-prompt cases fail; let `closingRule` reach past one block for an edit and the edit case fails.

Consumer-declaration: none -- no host-file key, command or contract changes; only which panes the board reads as a safety prompt.
