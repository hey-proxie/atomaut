`follow_pr { pull, stop?, confirm }` hands the board a pull request that no run opened. The board starts the reviewer once on each green head, lists it in `needs_attention` under needs you while it is red, conflicts, or has a review that asks for changes or a decision, and ends the following when it is merged or closed. With no `pull` it lists what is followed.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/mcp/follow-tool.test.ts src/ticket-mode/followed-pulls src/ticket-mode/hook-pull-routes.test.ts
```

Mutation: make `owesReview` in `src/ticket-mode/followed-pulls/look.ts` answer false always, and "a refused start is said in the list, and asked again only later or at a new head" fails.

Consumer-declaration: none -- no host file key and no plugin contract changes; the board keeps one new file, `followed-pulls.json`, in its state directory.
