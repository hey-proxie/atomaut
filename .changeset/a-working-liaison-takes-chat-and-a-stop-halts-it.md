---
"agent-org": minor
---

A chat message can reach the liaison while it is working, and a spoken "stop" halts it (HEY-69). `messaging.liveDelivery: ["liaison"]` in `project.json` types a message into a working liaison seat at once; it is off unless you add it. Without it, a message queued for the liaison is now delivered as soon as its seat is free, without waiting for the next tick. `agent-org interrupt:session liaison` sends it Escape, and a voice provider's `stop` intent does the same after stopping its speech. The listener's intent ledger lines change from `direction: "intent"` to `direction: "in", kind: "intent"`.
