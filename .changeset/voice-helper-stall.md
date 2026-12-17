---
"agent-org": patch
---

The voice listener no longer goes deaf when the voice helper stops sending audio without closing its stream. If the helper sends nothing at all for 3 s, the listener ends the run and asks again a second later, saying so in the log. Before this, a stream left open with no frames kept the listener waiting until the helper was killed by hand.
