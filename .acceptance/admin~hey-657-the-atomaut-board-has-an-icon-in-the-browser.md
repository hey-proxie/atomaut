The board has an icon: in the tab, on a phone's home screen, on the pairing page and beside the name in its header (HEY-657).

Acceptance:

```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/ui-server/icons/ src/ticket-mode/ui-server/build-pages.test.ts src/ticket-mode/ui-server/worker-link.test.ts
```
