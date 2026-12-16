## Acceptance

- `plugins/voice/listen.test.ts`: "after a stop, talk in the room is not sent on: it waits for the wake phrase again" forwards only the message before the stop and the one after the next "hey Claude".
- The stop tests now expect the sleep cue and the sleep intent after the stop, awake, over a reply and by barge-in.

Mutation: replacing `#stopAndSleep()` with `#stop()` at either call site fails the new test or the barge-in test.

Consumer declaration: none; the listener's behaviour changes, no interface does.
