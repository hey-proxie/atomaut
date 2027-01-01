---
"atomaut": patch
---

A worker whose turn the model provider did not answer (a server error, an overload, a lost connection or a timeout) keeps its run: the board waits and tells it to carry on, up to seven times over about five hours, instead of reading it as stopped, starting a fresh agent and then asking you.
