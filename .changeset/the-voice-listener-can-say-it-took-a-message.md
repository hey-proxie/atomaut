---
"agent-org": minor
---

The voice plugin has an `ack` setting: how a message the listener took is acknowledged. `earcon`, the default, is the `Tink` sound as before. `spoken` says a short phrase instead ("Got it.", "On it." or "One sec.", a different one each time) through the speech server like a reply, so a stop or talking over it cuts it; it is left out while the person is still talking or something else plays. `off` acknowledges nothing. With `earcons: false` and `ack: spoken`, there are no system sounds and each message is still acknowledged aloud.
