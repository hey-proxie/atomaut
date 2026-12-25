A pass over the run scopes in which herdr says it has no such pane, for a pane it listed a moment before, treats that pane as closed: the pass goes on and logs no failure. Any other failed read still stops the whole pass. Tailscale's line about a proxied connection on 127.0.0.1 that was closed while it was written to is information, in the store's rules and in the shipper's.

Acceptance:

```bash
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/run-scope/end-left-scopes.test.ts src/monitoring
```
