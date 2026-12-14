---
"agent-org": minor
---

The messaging contract is 1.2, additive only, so a voice provider can be written against it: `capabilities.spoken` and `capabilities.duplex`, `interrupt`, a provider `identity` with `inbound.accept`, and stop, wake and sleep intents on `onIntent` that never reach the liaison's queue. The conformance suite checks them. Telegram declares none and behaves as before (HEY-68).
