---
"atomaut": patch
---

An answer to a session ask is no longer lost when the worker declares the same wait again before it was told: the board records when each answer was handed to the worker, hands over every untold one with its next wake, and `answer_session_ask` says whether the run is waiting or at work (HEY-405).
