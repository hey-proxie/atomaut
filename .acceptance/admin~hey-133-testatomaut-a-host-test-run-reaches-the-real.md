A test run takes `HERDR_WORKSPACE_ID` and `AGENT_ORG_GH_ROLE` out of its environment, beside `GH_CONFIG_DIR` (HEY-133). The agents host's `gh` wrapper then refuses a test's call before `gh-real` and before its ledger, so a test run no longer reaches GitHub as the workers' App. CI has neither variable and no wrapper.

Acceptance:
```bash
node --import ./src/test-host-setup.ts --test src/test-host.test.ts src/test-host-gh.test.ts
```

Mutation: empty `GH_ROUTING_ENV` in `src/test-host.ts` and "after the test host is laid the same call is refused by the wrapper" and "a ticket run's variables and, HEY-133, the ones `gh` is routed by are taken out" fail.
