---
"agent-org": minor
---

voice: `messaging.turnModel: "on"` lets Smart Turn v3 (pipecat-ai), an 8 MB model run on this machine by onnxruntime-node (a new optional dependency), decide from the sound of what was said whether a pause ends the turn, instead of a guess from the last word. A pause for thought no longer cuts the person off, and a finished sentence ends after a quarter of a second. Off by default; without the runtime or the model the pause rules decide, and the log says why once.
