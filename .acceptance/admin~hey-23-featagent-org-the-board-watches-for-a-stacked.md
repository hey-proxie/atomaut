HEY-23: the board watches, from GitHub's own record, for a stacked pull request of a repository that a bot queues or merges after the watch began. A plan names it `Observe: stack-merge <owner/repo>` with `Pass: present` and a `Window:`. A stacked pull request (an `added_to_stack` event on its issue timeline) whose earliest settle (`added_to_merge_queue`, `auto_merge_enabled` or `merged`) is by an account of type `Bot` at or after the window began closes the check passed, quoting `<repo>#<n>`, how, who and when. One a user settled keeps the check open and is named in the handoff when the window closes; a pull request outside a stack, a settle before the window and a source the board cannot read (logged) are no sighting; a window that closes with nothing seen is handed to an agent, never passed. The watch only reads (code host contract 4.11, optional `readStackSettles`; `gh api` GETs only).

Step 2 of 2: `docs/guide/ticket-mode.md` names `stack-merge <owner/repo>` among the windowed forms (six now), with what it reads, that it takes `Pass: present` only, and that a person's settle is named in the handoff.

Acceptance:
```bash
grep -q 'Six specs are a window over one source' docs/guide/ticket-mode.md && grep -q '`stack-merge <owner/repo>`' docs/guide/ticket-mode.md
npm run typecheck && npm run lint
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/after-merge/observe-stack-merge.test.ts src/ticket-mode/after-merge/sweep-stack-merge.test.ts src/ticket-mode/after-merge/plan-section.test.ts plugins/github/stack-settles.test.ts plugins/github/no-per-pull-reads.test.ts
```

Mutation: make `timelineIn` take the LATEST settle instead of the earliest and the #1872 case (a person queued it, the queue merged it) fails; drop the `settle.at >= began` filter in `stackStep` and the before-the-watch case fails; read `settle.bot` as true for every actor and the user's-settle cases fail; close the window as passed when no settle was seen and the handed-on case fails.

Consumer-declaration: none -- no host file key changes. The code host contract gains an optional operation (4.11) that the GitHub plugin implements.
