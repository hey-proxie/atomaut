With the voice front on, the person no longer hears the same acknowledgement twice. The front's spoken sentence is handed to the liaison along with the message, and the liaison is told to answer once.

What happened (2026-12-17, the owner's work board): the front answered "PASS: Let me check…" and spoke it. The liaison then followed the spoken brief's "send a one-line reply saying what you are about to check" and said nearly the same thing again before its answer.

The acceptance criteria, and the test that proves each:

- A message the front passes on with a sentence reaches `onForward` prefixed with `(They have already heard you say "<sentence>" Do not send a holding line or say that again: reply once, with the answer.)`, and the front's sentence is the only thing spoken: `ack front: a message the front passes on reaches the liaison told what the person already heard ...` (`plugins/voice/index.test.ts`).
- Small talk the front answers alone is still not forwarded. A pass with no sentence (front unsure, or no front) is forwarded as said, with no prefix: `with a voice front, its sentence is said first ...` (`plugins/voice/listen.test.ts`).

Mutation: forwarding `accepted` unchanged turns both tests red. Adding the prefix when the front said nothing turns the third case of the listen test red.

Consumer declaration: none; the forwarded message's `text` gains a prefix only when a front spoke, and no other code reads it.

Acceptance:
```bash
npm run typecheck && npm run lint
npx rstest run --config scripts/rstest/rstest.config.ts plugins/voice/index.test.ts plugins/voice/listen.test.ts plugins/voice/front.test.ts
```
