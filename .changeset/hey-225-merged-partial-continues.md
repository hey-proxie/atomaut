---
"atomaut": patch
---

A ticket whose partial pull request merged is no longer stuck (HEY-225). The settle sweep reads a declaration that says which steps remain (`steps 3-5 remain`) as step 2 finished and queues step 3 itself, and a person's Queue now continues any merged partial run the sweep leaves: one the tracker reads Completed, one whose merged bodies are unread, one whose words name no countable step (queued with what merged and what remains in its brief, under `## What already merged`). A merge that declared Closes, a canceled or duplicate ticket and a pass of a repeating step are still refused, with a sentence. Retry, Respond and `close` on such a run now say to queue it.
