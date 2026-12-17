# Keep the listener's release until it moves off it

On 2026-12-17 the board updated from v0.416.3 to v0.418.0 while the voice listener, which restarts itself at a quiet moment, still ran v0.416.3. The update removed v0.416.3 as "no run uses it", and the listener's next two forwarded messages failed: `Cannot find module '.../versions/v0.416.3/src/...'`, said as "the queue could not be reached".

- The listener's note now records the release it runs (`root`), and the update's prune keeps that release while the note is fresh and its process alive: `an update while a listener that restarts itself still runs an old release keeps that release; once the listener has ended, the next update removes it`.
- A stale note keeps nothing, and an unreadable queue still prunes nothing.
- A fresh note that names no release, written by a listener started before notes named one (the listener running when this release lands), is restarted by the updater onto the new release, never left running while its release is removed: `a fresh note that names no release ... is restarted by the updater ...`. Treating such a note as one that restarts itself fails that test.
- Removing the listener from what the prune keeps fails the first test; writing the note without its release fails it too.

```bash
A11Y_PRIVATE_TMP_BASE=$PWD/.ptmp pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/install/keep-listener-release.test.ts src/messaging/release-watch.test.ts src/messaging/listen.test.ts
```
