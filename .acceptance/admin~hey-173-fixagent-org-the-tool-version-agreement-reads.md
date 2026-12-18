On a host with an installed `<agent-org home>/tool/current`, the tool-version agreement's `tool` runner is `current`'s version folder name (not host.json's stale checkout), a `main-<sha>` folder reads UNKNOWN, an unresolvable link is UNREAD, and the cycle is the tag lag plus two update intervals (29 min). A host with no `current` reads its checkout as before (HEY-173).

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/lib/tool-version-agreement-installed.test.ts src/packaging/tool-version-agreement.test.ts
```

Mutation: make `readFacts` ignore `installed` (always `readToolCheckout`), and "a host that runs current is read at current's folder, not the checkout" fails.

Consumer-declaration: none -- no host file key or contract changes.
