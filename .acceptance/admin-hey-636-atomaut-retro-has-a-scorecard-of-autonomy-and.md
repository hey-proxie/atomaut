`atomaut retro`, its MCP tool and `GET /api/retro` end with a scorecard of autonomy and quality, worked out from the logs that already exist (HEY-636, step 1 of 4). The fixture's totals are written out by hand in the test.

Acceptance:

```bash
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/scorecard/scorecard.test.ts src/ticket-mode/retro-figures/figures.test.ts src/ticket-mode/retro-figures/route.test.ts src/mcp/retro/retro-tool.test.ts src/ticket-mode/retro-figures/record.test.ts
```
