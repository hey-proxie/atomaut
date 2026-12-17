An update waits for a quiet moment to restart the voice listener.

What happened (2026-12-17, the owner's MacBook): the board updated itself mid-conversation, and `agent-org update` restarted the listener at once. The owner was cut off, and the conversation's awake state was lost, so it stopped hearing them until "hey Claude".

The acceptance criteria, and the test that proves each:

- The update leaves a running listener whose note says it restarts itself, and says so; the instance still restarts: `update leaves a running listener that restarts itself at a quiet moment, and says so ...` (`src/install/update.test.ts`). A listener with no such note is restarted as before: `update restarts a running listener that does not say it restarts itself`.
- The note counts only while fresh and its process runs, and is cleared when the listener ends: `the updater leaves the restart to a listener whose note is fresh ...` (`src/messaging/release-watch.test.ts`).
- A process started through `current` is replaced once `current` names another release, and only then; the check runs at most once a window: the two other tests in that file, over real links.
- The voice listener is never asked while awake, hears the whole question said after the release moved, and ends at the first quiet moment once asleep: `a new release waits for a quiet moment ...` (`plugins/voice/listen.test.ts`); with the release unchanged it keeps listening.
- End to end, `messaging:listen` over the real voice plugin, with `current` moved, ends with a failure (so launchd starts it again) and the line saying why, and leaves no note: `a voice listener whose release current no longer names ends at its first quiet moment ...` (`src/messaging/listen.test.ts`).

Consumer declaration: none.

Acceptance:
```bash
A11Y_PRIVATE_TMP_BASE=$PWD/.ptmp npx -y pnpm@10.34.5 -s exec rstest run --config scripts/rstest/rstest.config.ts src/messaging/release-watch.test.ts src/messaging/listen.test.ts plugins/voice/listen.test.ts plugins/voice/index.test.ts
```
