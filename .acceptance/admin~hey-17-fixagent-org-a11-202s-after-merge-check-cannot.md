HEY-17: `agent-org ticket:ui-served [--json]` prints which UI build the board serves at `/` (the build's folder, its release, whether it is this version's own or an older release's fallback, and the title of its root page), and that `/next` leads to `/`. It is read from the files the board serves from, with the server's own functions (`servedCandidates`, `findBuild`, `noBuildOf`, `movedFromNext`), so a run with no board key can verify an After-merge check about the UI. With no build it says so, says the board shows its Updating (or missing-build) page, and exits 1. The verifier's brief names it.

The block runs typecheck and lint, then the command's own tests (the build and its title, the fallback, no build, nothing changed on disk, answered with no key while the running board still gives an unpaired request only the pairing page), the hook's (the command is let through; the key file and the pairing code and page address routes are still refused) and the brief's.

On the base there is no `ticket:ui-served`, so its tests do not load and the brief's assertion fails. The hook's refusal assertions pass there too: the hook is not changed.

Acceptance:
```bash
npm run typecheck && npm run lint
node --import ./src/test-host-setup.ts --test src/ticket-mode/ui-served-command.test.ts src/ticket-mode/hook-ui-served-read.test.ts src/ticket-mode/after-merge/verify.test.ts src/packaging/bin-commands.test.ts
```
