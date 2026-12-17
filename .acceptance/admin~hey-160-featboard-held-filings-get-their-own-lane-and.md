Held filings get their own lane and MCP tools (HEY-160). `needs_attention` and the Runs page split items into four lanes: needs you (a person must decide), findings waiting (held filings), watching and health; only the first counts as needs-you. The four held "pnpm 12" findings are one group. `filings`, `filing_release`, `filing_dismiss` and `filing_merge` list, release, dismiss and merge held filings through `/api/filings`, which only write the person's marks (`filing-marks.json`); the board's filing pass files what was released at its next tracker refresh.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/board-filing/held.test.ts src/ticket-mode/board-filing/marks.test.ts src/ticket-mode/board-filing/route.test.ts src/ticket-mode/board-filing/sweep-marks.test.ts src/mcp/filing-tools.test.ts src/mcp/attention/lanes.test.ts src/mcp/attention/filing-items.test.ts src/mcp/needs-attention.test.ts src/mcp/read-tools.test.ts src/ticket-mode/hook-filings-route.test.ts
```

Mutation: make `laneOf` answer needs-you for every `filing-held` item and the findings-waiting cases of `lanes.test.ts` fail; set `SIMILARITY` in `held.ts` to 0.99 and the four-pnpm group case of `held.test.ts` fails.

Consumer-declaration: none -- no host file key or contract changes.
