# A live seat takes chat while busy

`prompt-session.ts` refuses to type into a working seat, because a prompt typed into a live turn interleaves with it; a busy seat's order waits in the queue for `work:tick`. For the liaison, whose only job is the chairman's chat, that wait makes a spoken correction arrive minutes late, and Claude Code takes a user message mid-turn and folds it into the running turn. So we make one narrow exception: a seat in `LIVE_SEATS` (only `liaison`), prompted by `converse.ts` with `live: true` because the project's `messaging.liveDelivery` names it, is typed into while `working`, with one `agent prompt` and no `/clear` or `/compact`. The command line cannot ask for it, no other seat gets it, and a `blocked` seat is still queued.

## Considered options

- Drain the queue faster for every seat: still waits for the turn to end, so it does not steer the turn.
- Allow live delivery from the command line: would let any author interleave with any seat, which is what the rule exists to stop.

## Consequences

The liaison may receive a message in the middle of a tool call. That is the intended behaviour. Every other seat keeps the no-interleave rule unchanged.

## Paths

- `src/sessions/prompt-session.ts`
