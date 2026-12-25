The `gh-listen` source of GitHub change hints (HEY-287, step 4 of 4): for a repository no webhook serves, the board runs `gh event listen --follow` on the open pull requests of runs, reads one when its listener attaches and on each event, and leaves it to the timers, saying why, where listening fails.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/change-hints/ plugins/github/event-listen.e2e.test.ts plugins/github/conformance.test.ts src/plugins/fakes/code-host.test.ts src/mcp/read-tools.test.ts src/packaging/gh-call-inventory.test.ts
```

Mutation: in `listen-source.ts`, make `attachedTo` also call `memory.failures.delete(url)` and "a listener that attaches and ends at once is not restarted for ever" in `listen-source.test.ts` fails.

Consumer-declaration: the code host contract is 4.18, which adds the optional `listenToPull`; `tickets.eventSources` also accepts `"gh-listen"`.
